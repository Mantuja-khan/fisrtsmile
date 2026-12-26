import Order from "../models/Order.js";
import Product from "../models/Product.js";
import dotenv from "dotenv";
import { trackShipmentByAWB, createShiprocketOrder } from "../services/shiprocketService.js";
import { generatePayUHash, verifyPayUResponseHash } from "../services/payuService.js";
import { findShiprocketOrderByAnyId, syncRecentShiprocketOrders } from "./shiprocketController.js";
import { deductStockForOrder, restoreStockForOrder } from "../utils/inventory.js";
dotenv.config();

// @desc    Create new order
// @route   POST /api/orders
// @access  Public (or Private)
export const addOrderItems = async (req, res) => {
  const {
    orderItems,
    shippingAddress,
    paymentMethod,
    itemsPrice,
    taxPrice,
    shippingPrice,
    totalPrice,
    customer_name,
    customer_email,
    customer_phone,
  } = req.body;

  if (orderItems && orderItems.length === 0) {
    res.status(400).json({ message: "No order items" });
    return;
  } else {
    // Verify stock availability before creating order
    for (const item of orderItems || []) {
      const prod = item.product_id && item.product_id.match?.(/^[0-9a-fA-F]{24}$/)
        ? await Product.findById(item.product_id)
        : item.name
          ? await Product.findOne({ name: item.name })
          : null;
      if (prod) {
        const stockQty =
          typeof prod.stock === "number"
            ? Math.max(0, prod.stock)
            : prod.in_stock === false
              ? 0
              : 100;
        const reqQty = Math.max(1, Number(item.qty || item.quantity || 1));
        if (stockQty <= 0 || stockQty < reqQty) {
          res.status(400).json({
            message:
              stockQty <= 0
                ? `${prod.name} is currently out of stock`
                : `Only ${stockQty} unit(s) available for ${prod.name}`,
          });
          return;
        }
      }
    }

    const order_number = "ORD" + Date.now();
    const order = new Order({
      order_number,
      items: orderItems.map((i) => ({
        product: i.product_id,
        name: i.name,
        quantity: i.qty,
        price: i.price,
        image: i.image,
      })),
      shipping_address: shippingAddress,
      payment_method: paymentMethod,
      subtotal: itemsPrice,
      shipping: shippingPrice,
      cod_charge: paymentMethod === "cod" ? 60 : 0,
      total: totalPrice,
      customer_name,
      customer_email,
      customer_phone,
      user: req.user ? req.user._id : null,
      user_unique_id: req.user?.unique_id || "",
    });

    const createdOrder = await order.save();
    // For COD orders, deduct stock immediately on placement.
    // For online payment orders, stock is deducted after payment succeeds (handlePayUResponse).
    if (String(paymentMethod || "").toLowerCase() === "cod") {
      await deductStockForOrder(createdOrder._id);
    }
    res.status(201).json(createdOrder);
  }
};

// @desc    Get order by ID
// @route   GET /api/orders/:id
// @access  Private
export const getOrderById = async (req, res) => {
  const order = await Order.findById(req.params.id).populate("user", "full_name email unique_id");

  if (!order) {
    res.status(404).json({ message: "Order not found" });
    return;
  }

  const ownerId = order.user?._id ? order.user._id.toString() : order.user ? order.user.toString() : null;
  if (req.user.role !== "admin" && ownerId !== req.user._id.toString()) {
    res.status(401).json({ message: "Not authorized to view this order" });
    return;
  }

  res.json(order);
};

// @desc    Update order status
// @route   PUT /api/orders/:id/status
// @access  Private/Admin
export const updateOrderStatus = async (req, res) => {
  const order = await Order.findById(req.params.id);

  if (order) {
    const prevStatus = String(order.status || "").toLowerCase();
    const nextStatus = req.body.status || order.status;
    const nextLower = String(nextStatus || "").toLowerCase();

    order.status = nextStatus;
    if (req.body.refund_status !== undefined) {
      order.refund_status = req.body.refund_status;
    }
    if (req.body.isPaid !== undefined) {
      order.isPaid = req.body.isPaid;
      if (req.body.isPaid && !order.paidAt) {
        order.paidAt = Date.now();
      }
    }

    // Include dynamic shipment/tracking attribution if sent
    if (req.body.awb_code !== undefined) order.awb_code = req.body.awb_code;
    if (req.body.shipment_id !== undefined) order.shipment_id = req.body.shipment_id;
    if (req.body.tracking_url !== undefined) order.tracking_url = req.body.tracking_url;

    const isBecomingRestorable = nextLower === "cancelled" || nextLower === "returned";
    const wasRestorable = prevStatus === "cancelled" || prevStatus === "returned";

    if (isBecomingRestorable && !order.cancelled_at) {
      order.cancelled_at = new Date();
    }

    const updatedOrder = await order.save();

    if (isBecomingRestorable) {
      await restoreStockForOrder(updatedOrder._id);
    } else if (wasRestorable && !isBecomingRestorable) {
      await Order.updateOne(
        { _id: updatedOrder._id },
        { $set: { stock_deducted: false, stock_restored: false } }
      );
      if (updatedOrder.isPaid || String(updatedOrder.payment_method || "").toLowerCase() === "cod") {
        await deductStockForOrder(updatedOrder._id);
      }
    } else if (updatedOrder.isPaid && !updatedOrder.stock_deducted && !isBecomingRestorable) {
      await deductStockForOrder(updatedOrder._id);
    }

    res.json(updatedOrder);
  } else {
    res.status(404).json({ message: "Order not found" });
  }
};

// @desc    Get all orders
// @route   GET /api/orders
// @access  Private/Admin
export const getOrders = async (req, res) => {
  await syncRecentShiprocketOrders();
  const orders = await Order.find({}).sort({ createdAt: -1 });
  res.json(orders);
};

// @desc    Get logged in user orders
// @route   GET /api/orders/myorders
// @access  Private
export const getMyOrders = async (req, res) => {
  const cleanPhone = req.user.phone ? req.user.phone.replace(/\D/g, "") : "";
  const phone10 = cleanPhone.length > 10 ? cleanPhone.slice(-10) : cleanPhone;

  if (!phone10 && req.user.role !== "admin") {
    return res.status(403).json({ message: "Please login with your phone number to view orders." });
  }

  let query = { user: req.user._id };
  if (phone10) {
    const uniqueVariants = [
      ...new Set([req.user.phone, phone10, `+91${phone10}`, `91${phone10}`, `0${phone10}`].filter(Boolean)),
    ];
    query = {
      $or: [
        { user: req.user._id },
        { user: null, customer_phone: { $in: uniqueVariants } },
        { user: null, "shipping_address.phone": { $in: uniqueVariants } },
      ],
    };
  }
  const orders = await Order.find(query).sort({ createdAt: -1 });
  res.json(orders);
};

// @desc    Get order by order number (supports local ORD... and Shiprocket order_id / fastrr_order_id)
// @route   GET /api/orders/track/:orderNumber
// @access  Public
export const getOrderByNumber = async (req, res) => {
  try {
    const rawNum = String(req.params.orderNumber || "").trim();
    if (!rawNum) {
      return res.status(400).json({ message: "Order ID is required" });
    }

    const escaped = rawNum.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`^${escaped}$`, "i");

    const order = await Order.findOne({
      $or: [
        { order_number: regex },
        { shiprocket_order_id: regex },
      ],
    }).lean();

    // Also try fetching live Shiprocket order details
    const srLookupId = order?.shiprocket_order_id || (!order ? rawNum : null);
    let srOrder = null;
    if (srLookupId) {
      srOrder = await findShiprocketOrderByAnyId(srLookupId);
    }

    if (order && !srOrder) {
      return res.json(order);
    }

    if (srOrder) {
      const addr = srOrder.shipping_address;
      const formattedName = addr
        ? [addr.first_name, addr.last_name].filter(Boolean).join(" ").trim()
        : "";
      const mapSrToStoreStatus = (srStatus, dbStatus) => {
        if (dbStatus) return dbStatus.toLowerCase();
        const s = String(srStatus || "").toUpperCase();
        if (s === "FAILED") return "cancelled";
        if (s === "SUCCESS") return "processing";
        return "placed";
      };

      return res.json({
        _id: order?._id ? String(order._id) : srOrder.order_id,
        db_id: order?._id ? String(order._id) : undefined,
        order_number: order?.order_number || srOrder.order_id,
        shiprocket_order_id: srOrder.order_id,
        fastrr_order_id: srOrder.fastrr_order_id || null,
        status: mapSrToStoreStatus(srOrder.status, order?.status),
        shiprocket_status: srOrder.status,
        createdAt: srOrder.order_created_date || order?.createdAt || new Date().toISOString(),
        edd: srOrder.edd || null,
        shipping_plan: srOrder.shipping_plan || null,
        total: Number(srOrder.total_amount_payable ?? order?.total ?? srOrder.subtotal_price ?? 0),
        subtotal: Number(srOrder.subtotal_price ?? order?.subtotal ?? 0),
        shipping: Number(srOrder.shipping_charges ?? order?.shipping ?? 0),
        cod_charge: Number(srOrder.cod_charges ?? order?.cod_charge ?? 0),
        discount: Number(srOrder.total_discount ?? order?.discount ?? 0),
        payment_method: srOrder.payment_type || order?.payment_method || "PREPAID",
        payment_status: srOrder.payment_status || (order?.isPaid ? "Success" : "Pending"),
        isPaid:
          String(srOrder.payment_status || "").toLowerCase() === "success" ||
          Boolean(order?.isPaid),
        customer_name: formattedName || order?.customer_name || "Customer",
        customer_phone: srOrder.phone || addr?.phone || order?.customer_phone || "",
        shipping_address: addr
          ? {
              address: [addr.line1, addr.line2, addr.landmark].filter(Boolean).join(", "),
              city: addr.city || "",
              state: addr.state || "",
              pincode: addr.pincode || "",
            }
          : order?.shipping_address,
        items: srOrder.items || order?.items || [],
        awb_code: order?.awb_code || srOrder.awb_code || "",
        tracking_url: order?.tracking_url || srOrder.tracking_url || "",
      });
    }

    return res.status(404).json({ message: "Order not found" });
  } catch (error) {
    console.error("Track order error:", error);
    return res.status(500).json({ message: "Failed to track order" });
  }
};

// @desc    Cancel order by user
// @route   PUT /api/orders/:id/cancel
// @access  Private
export const cancelOrder = async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (order) {
    if (
      order.user &&
      order.user.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      res.status(401).json({ message: "Not authorized" });
      return;
    }
    order.status = "Cancelled";
    order.cancelled_at = new Date();
    const updatedOrder = await order.save();
    await restoreStockForOrder(updatedOrder._id);
    res.json(updatedOrder);
  } else {
    res.status(404).json({ message: "Order not found" });
  }
};

// @desc    Request Return order by user
// @route   PUT /api/orders/:id/return
// @access  Private
export const returnOrder = async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (order) {
    if (
      order.user &&
      order.user.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      res.status(401).json({ message: "Not authorized" });
      return;
    }
    // Only allow return request if delivered
    if (order.status.toLowerCase() !== "delivered") {
      res.status(400).json({ message: "Only delivered orders can be returned" });
      return;
    }
    order.status = "Return Requested";
    const updatedOrder = await order.save();
    res.json(updatedOrder);
  } else {
    res.status(404).json({ message: "Order not found" });
  }
};

// @desc    Track order live shipment via Shiprocket AWB
// @route   GET /api/orders/:id/track-shipment
// @access  Private
export const trackShipment = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });

    const awb = order.awb_code;
    if (!awb) {
      return res.status(400).json({ message: "Tracking not active for this order yet" });
    }

    const trackingData = await trackShipmentByAWB(awb);
    res.json(trackingData);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to retrieve tracking data from Shiprocket", error: error.message });
  }
};

// @desc    Initialize PayU payment
// @route   POST /api/orders/:id/payu
export const initPayUPayment = async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) return res.status(404).json({ message: "Order not found" });

  const PAYU_MERCHANT_KEY = process.env.PAYU_MERCHANT_KEY || "test_key";
  const PAYU_SALT = process.env.PAYU_SALT || "test_salt";

  const txnParams = {
    key: PAYU_MERCHANT_KEY,
    salt: PAYU_SALT,
    txnid: order._id.toString(),
    amount: order.total.toFixed(2),
    productinfo: "Toys Collection Purchase",
    firstname: order.customer_name ? order.customer_name.split(" ")[0] : "Customer",
    email: order.customer_email || req.user?.email || "no-email@dummy.com",
    udf1: order.order_number,
  };

  const hash = generatePayUHash(txnParams);

  const apiBaseUrl = `${req.protocol}://${req.get("host")}/api`;

  res.json({
    hash,
    key: txnParams.key,
    txnid: txnParams.txnid,
    amount: txnParams.amount,
    productinfo: txnParams.productinfo,
    firstname: txnParams.firstname,
    email: txnParams.email,
    phone: order.shipping_address.phone || "",
    surl: `${apiBaseUrl}/orders/payu/response`,
    furl: `${apiBaseUrl}/orders/payu/response`,
    udf1: txnParams.udf1,
    action:
      process.env.PAYU_MODE === "PROD"
        ? "https://secure.payu.in/_payment"
        : "https://test.payu.in/_payment",
  });
};

// @desc    Handle PayU POST back response (SURL/FURL)
// @route   POST /api/orders/payu/response
export const handlePayUResponse = async (req, res) => {
  const PAYU_SALT = process.env.PAYU_SALT || "test_salt";
  const isValid = verifyPayUResponseHash(req.body, PAYU_SALT);
  const host = req.get("host") || "";
  const isLocal =
    host.includes("localhost") ||
    host.includes("127.0.0.1") ||
    host.startsWith("192.168.") ||
    host.startsWith("10.") ||
    host.startsWith("172.");
  const frontendBase = isLocal
    ? "http://localhost:5173"
    : process.env.FRONTEND_URL || "https://trivoxotoys.com";

  if (!isValid) {
    console.error("🚫 PayU Hash Compromise Alert!");
    return res.redirect(`${frontendBase}/payment-failed?reason=hash_mismatch`);
  }

  const { txnid, status, mihpayid } = req.body;

  try {
    const order = await Order.findById(txnid);
    if (!order) {
      return res.redirect(`${frontendBase}/payment-failed?reason=order_missing`);
    }

    if (status === "success") {
      if (!order.isPaid) {
        order.isPaid = true;
        order.paidAt = Date.now();
        order.payment_id = mihpayid;
        order.status = "Processing";
        const saved = await order.save();

        await deductStockForOrder(saved._id);
        createShiprocketOrder(saved);
      } else if (!order.stock_deducted) {
        await deductStockForOrder(order._id);
      }
      return res.redirect(`${frontendBase}/payment-success?id=${order.order_number}`);
    } else {
      return res.redirect(`${frontendBase}/payment-failed?id=${order.order_number}`);
    }
  } catch (err) {
    console.error("PayU Response Error:", err);
    return res.redirect(`${frontendBase}/payment-failed`);
  }
};
