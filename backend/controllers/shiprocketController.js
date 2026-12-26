import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import axios from 'axios';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { deductStockForOrder, restoreStockForOrder } from '../utils/inventory.js';

// Helper function to deterministically convert any string ID to a safe 32-bit positive integer
const convertToNumericId = (idStr, suffix = "") => {
  if (!idStr) return 0;
  const cleanStr = idStr.toString();
  // If it's already a valid number/numeric string, parse it directly
  if (/^\d+$/.test(cleanStr)) {
    return Number(cleanStr);
  }
  let hash = 0;
  const strToHash = cleanStr + suffix;
  for (let i = 0; i < strToHash.length; i++) {
    const char = strToHash.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0; // Convert to 32bit integer
  }
  return Math.abs(hash);
};

// Helper function to format a product to match the required user/Shopify format
const formatProduct = (product) => {
  const numericId = convertToNumericId(product._id);
  const variantId = convertToNumericId(product.shiprocketVariantId || product._id, "-variant");
  const stockQty =
    typeof product.stock === "number"
      ? Math.max(0, product.stock)
      : product.in_stock === false
        ? 0
        : 100;
  const effectiveInStock = stockQty > 0;

  return {
    id: numericId,
    title: product.name,
    body_html: `<p>${product.description || ""}</p>`,
    vendor: product.brand || "Default Vendor",
    product_type: product.category ? (product.category.name || product.category.toString()) : "",
    created_at: product.createdAt,
    handle: product.name
      ? product.name.toLowerCase().replace(/ /g, '-').replace(/[^\w-]+/g, '')
      : product._id.toString(),
    updated_at: product.updatedAt,
    tags: product.badge || "",
    status: effectiveInStock ? "active" : "draft",
    variants: [
      {
        id: variantId,
        title: product.badge || "Default",
        price: product.price ? product.price.toFixed(2) : "0.00",
        compare_at_price: product.mrp ? product.mrp.toFixed(2) : null,
        sku: product.sku || product._id.toString(),
        quantity: effectiveInStock ? stockQty : 0,
        created_at: product.createdAt,
        updated_at: product.updatedAt,
        taxable: true,
        option_values: {
          Color: product.badge || "Default",
          Size: "Default"
        },
        grams: Math.round((product.weight || 0.5) * 1000),
        image: {
          src: product.image || ""
        },
        weight: Number(((product.weight || 0.5) * 2.20462).toFixed(2)),
        weight_unit: "lb"
      }
    ],
    image: {
      src: product.image || ""
    },
    images: (product.images || []).map(img => (typeof img === 'object' ? img : { src: img })),
    options: [
      {
        name: "Color",
        values: [product.badge || "Default"]
      },
      {
        name: "Size",
        values: ["Default"]
      }
    ],

    // Admin Compatibility Fields
    _id: numericId,
    name: product.name,
    description: product.description || "",
    price: product.price,
    mrp: product.mrp,
    category: product.category,
    brand: product.brand || "",
    badge: product.badge || "",
    age_range: product.age_range || "",
    stock: stockQty,
    show_stock: product.show_stock !== false,
    in_stock: effectiveInStock,
    show_in_hero: product.show_in_hero,
    is_sale: product.is_sale,
    offer_pct: product.offer_pct,
    offer_starts_at: product.offer_starts_at,
    offer_expires_at: product.offer_expires_at,
    weight: product.weight,
    length: product.length,
    breadth: product.breadth,
    height: product.height,
    sku: product.sku || "",
    asin: product.asin || "",
    shiprocketVariantId: product.shiprocketVariantId || ""
  };
};

// @desc    Get all products for Shiprocket
// @route   GET /api/shiprocket/products
// @access  Public
export const getShiprocketProducts = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 100;
    const skip = (page - 1) * limit;

    const query = {};

    // Filter by collection_id if provided
    if (req.query.collection_id) {
      const categories = await Category.find();
      const targetCategory = categories.find(
        (c) => convertToNumericId(c._id).toString() === req.query.collection_id
      );

      if (targetCategory) {
        query.category = targetCategory._id;
      } else {
        return res.json({ data: { total: 0, products: [] } });
      }
    }

    const total = await Product.countDocuments(query);
    const products = await Product.find(query)
      .populate("category")
      .skip(skip)
      .limit(limit);

    const result = products.map((product) => formatProduct(product));

    res.json({
      data: {
        total,
        products: result
      }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get all collections for Shiprocket
// @route   GET /api/shiprocket/collections
// @access  Public
export const getShiprocketCollections = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 100;
    const skip = (page - 1) * limit;

    const total = await Category.countDocuments();
    const categories = await Category.find()
      .skip(skip)
      .limit(limit);

    const result = categories.map((category) => {
      const createdAt = category.createdAt ? new Date(category.createdAt).toISOString() : new Date().toISOString();
      const updatedAt = category.updatedAt ? new Date(category.updatedAt).toISOString() : new Date().toISOString();

      return {
        id: convertToNumericId(category._id),
        updated_at: updatedAt,
        body_html: "",
        handle: category.slug || category.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, ''),
        image: category.image ? { src: category.image } : null,
        title: category.name,
        created_at: createdAt
      };
    });

    res.json({
      data: {
        total,
        collections: result
      }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get products by collection ID
// @route   GET /api/shiprocket/collection-products/:id
// @access  Public
export const getShiprocketCollectionProducts = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 100;
    const skip = (page - 1) * limit;

    let query = {};
    if (req.params.id) {
      // Find category by numeric ID if needed, or assume it's a mongo ID.
      // Shiprocket sends numeric IDs for collections.
      const categories = await Category.find();
      const targetCategory = categories.find(
        (c) => convertToNumericId(c._id).toString() === req.params.id || c._id.toString() === req.params.id
      );

      if (targetCategory) {
        query.category = targetCategory._id;
      } else {
        return res.json({ data: { total: 0, products: [] } });
      }
    }

    const total = await Product.countDocuments(query);
    const products = await Product.find(query)
      .populate("category")
      .skip(skip)
      .limit(limit);

    const result = products.map((product) => formatProduct(product));

    res.json({
      data: {
        total,
        products: result
      }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Helper Function
const getShiprocketCredentials = () => {
  const secretKey =
    process.env.SHIPROCKET_FASTARR_SECRET_KEY ||
    process.env.Secret_key ||
    process.env.SHIPROCKET_SECRET_KEY;

  const apiKey =
    process.env.SHIPROCKET_FASTARR_API_KEY ||
    process.env.API_key ||
    process.env.SHIPROCKET_API_KEY;

  return { apiKey, secretKey };
};

// ====================================================
// LOGIN TOKEN API
// POST /api/shiprocket/login-token
// ====================================================
export const loginToken = async (req, res) => {
  try {
    const { apiKey, secretKey } =
      getShiprocketCredentials();

    if (!apiKey || !secretKey) {
      return res.status(500).json({
        message:
          "Shiprocket credentials missing in .env",
      });
    }

    const payload = {
      address: true,
      timestamp: new Date().toISOString(),
    };

    const hmac = crypto
      .createHmac("sha256", secretKey)
      .update(JSON.stringify(payload))
      .digest("base64");

    const headers = {
      "X-Api-Key": apiKey,
      "X-Api-HMAC-SHA256": hmac,
      "Content-Type": "application/json",
    };

    let response;

    // Primary: new Fastrr API endpoint
    try {
      response = await axios.post(
        "https://fastrr-api-dev.pickrr.com/api/v1/access-token/login",
        payload,
        { headers }
      );
    } catch (primaryErr) {
      console.warn("Primary Fastrr endpoint failed, falling back to checkout-api.shiprocket.com:", primaryErr.message);
      // Fallback: legacy Shiprocket checkout API
      response = await axios.post(
        "https://checkout-api.shiprocket.com/api/v1/access-token/login",
        payload,
        { headers }
      );
    }

    res.json(response.data);
  } catch (err) {
    console.error(
      "Shiprocket login-token error:",
      err.response?.data || err.message
    );

    res.status(500).json(
      err.response?.data || {
        message: "Login token generation failed",
      }
    );
  }
};


// ====================================================
// CUSTOMER DATA API
// POST /api/shiprocket/customer-data
// ====================================================
export const customerData = async (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({
        message: "Customer token is required",
      });
    }

    const response = await axios.post(
      "https://checkout-api.shiprocket.com/api/v1/customer-data/",
      {
        token,
      }
    );

    res.json(response.data);
  } catch (err) {
    console.error(
      "Shiprocket customer-data error:",
      err.response?.data || err.message
    );

    res.status(500).json(
      err.response?.data || {
        message: "Customer data fetch failed",
      }
    );
  }
};

// ====================================================
// CHECKOUT TOKEN API
// POST /api/shiprocket/checkout-token
// ====================================================
export const checkoutToken = async (req, res) => {
  try {
    console.log("========== SHIPROCKET CHECKOUT DEBUG START ==========");
    console.log("RECEIVED REQ.BODY:", JSON.stringify(req.body, null, 2));

    const cartData = req.body.cartData || req.body.cart_data;
    const redirectUrl = req.body.redirectUrl || req.body.redirect_url;

    const payload = {
      cart_data: cartData,
      cartData: cartData,
      redirect_url: redirectUrl,
      redirectUrl: redirectUrl,
      timestamp: req.body.timestamp || new Date().toISOString(),
    };

    // Convert variant_id from string to number or hash MongoDB ID
    if (payload.cart_data?.items?.length) {
      payload.cart_data.items = payload.cart_data.items.map((item) => ({
        ...item,
        variant_id: convertToNumericId(item.variant_id, "-variant"),
      }));
    }
    if (payload.cartData?.items?.length) {
      payload.cartData.items = payload.cartData.items.map((item) => ({
        ...item,
        variant_id: convertToNumericId(item.variant_id, "-variant"),
      }));
    }

    console.log(
      "AFTER VARIANT CONVERSION:",
      JSON.stringify(payload.cart_data?.items || payload.cartData?.items, null, 2)
    );

    if (!cartData || !redirectUrl) {
      console.error("Validation error: cartData or redirectUrl is missing in req.body");
      return res.status(400).json({
        message: "cartData and redirectUrl are required at the root level of the request body.",
      });
    }

    // Prevent checkout when any item has 0 stock or exceeds available stock
    if (payload.cart_data?.items?.length) {
      const productMap = await buildProductLookupMap();
      for (const item of payload.cart_data.items) {
        const prod = productMap.get(String(item.variant_id || ""));
        if (prod) {
          const stockQty =
            typeof prod.stock === "number"
              ? Math.max(0, prod.stock)
              : prod.in_stock === false
                ? 0
                : 100;
          const reqQty = Math.max(1, Number(item.quantity || 1));
          if (stockQty <= 0 || stockQty < reqQty) {
            return res.status(400).json({
              message:
                stockQty <= 0
                  ? `${prod.name} is currently out of stock`
                  : `Only ${stockQty} unit(s) available for ${prod.name}`,
            });
          }
        }
      }
    }

    const { apiKey, secretKey } = getShiprocketCredentials();

    if (!apiKey || !secretKey) {
      console.error("Credentials error: Shiprocket credentials missing in .env");
      return res.status(500).json({
        message: "Shiprocket credentials missing in .env",
      });
    }


    // Stringify once so the HMAC hash and the Axios request body are guaranteed to be identical strings
    const rawBody = JSON.stringify(payload);

    console.log("PAYLOAD TYPE:", typeof payload);
    console.log("PAYLOAD OBJECT:", payload);
    console.log("RAW BODY:", rawBody);
    console.log("RAW BODY LENGTH:", rawBody.length);

    const hmac = crypto
      .createHmac("sha256", secretKey)
      .update(rawBody)
      .digest("base64");

    console.log("OUTGOING REQUEST DETAILS:");
    console.log("URL: https://checkout-api.shiprocket.com/api/v1/access-token/checkout");

    console.log("X-Api-Key:", apiKey);
    console.log("X-Api-HMAC-SHA256:", hmac);
    console.log("RAW BODY SENT:", rawBody);

    const response = await axios.post(
      "https://checkout-api.shiprocket.com/api/v1/access-token/checkout",
      rawBody,
      {
        headers: {
          "X-Api-Key": apiKey,
          "X-Api-HMAC-SHA256": hmac,
          "Content-Type": "application/json",
        },
      }
    );

    const initiatedSrOrderId =
      response.data?.result?.data?.order_id ||
      response.data?.data?.order_id ||
      response.data?.order_id;
    if (req.user && initiatedSrOrderId) {
      rememberCheckoutInitiator(String(initiatedSrOrderId), req.user);
    }

    console.log("SHIPROCKET SUCCESS RESPONSE STATUS:", response.status);
    console.log("SHIPROCKET SUCCESS RESPONSE DATA:", JSON.stringify(response.data, null, 2));
    console.log("========== SHIPROCKET CHECKOUT DEBUG END ==========");

    res.json(response.data);
  } catch (err) {
    console.error("STATUS:", err.response?.status);
    console.error("HEADERS:", err.response?.headers);
    console.error(
      "ERROR DATA:",
      JSON.stringify(err.response?.data, null, 2)
    );

    return res.status(err.response?.status || 500).json(
      err.response?.data || { message: err.message || "Failed to generate checkout token" }
    );
  }
};

// ====================================================
// REFUND INITIATE API
// POST /api/shiprocket/refund-initiate
// Proxies: POST https://checkout-api.shiprocket.com/api/v1/external/refund/initiate
// ====================================================
export const refundInitiate = async (req, res) => {
  try {
    const { apiKey, secretKey } = getShiprocketCredentials();

    if (!apiKey || !secretKey) {
      return res.status(500).json({ message: "Shiprocket credentials missing in .env" });
    }

    const payload = req.body;
    const rawBody = JSON.stringify(payload);

    const hmac = crypto
      .createHmac("sha256", secretKey)
      .update(rawBody)
      .digest("base64");

    console.log("========== SHIPROCKET REFUND INITIATE START ==========");
    console.log("PAYLOAD:", rawBody);

    const response = await axios.post(
      "https://checkout-api.shiprocket.com/api/v1/external/refund/initiate",
      rawBody,
      {
        headers: {
          "X-Api-Key": apiKey,
          "X-Api-HMAC-SHA256": hmac,
          "Content-Type": "application/json",
        },
      }
    );

    console.log("SHIPROCKET REFUND RESPONSE:", JSON.stringify(response.data, null, 2));
    console.log("========== SHIPROCKET REFUND INITIATE END ==========");

    res.json(response.data);
  } catch (err) {
    console.error("Shiprocket refund-initiate error:", err.response?.data || err.message);
    res.status(err.response?.status || 500).json(
      err.response?.data || { message: "Refund initiation failed" }
    );
  }
};

// ====================================================
// SHARED HELPERS FOR SHIPROCKET CHECKOUT ORDER APIS
// ====================================================
export const normalizePhone10 = (phone) => {
  if (!phone) return "";
  const digits = String(phone).replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const buildPhoneVariants = (phone) => {
  const clean10 = normalizePhone10(phone);
  if (!clean10) return [];
  return [
    ...new Set(
      [String(phone).trim(), clean10, `+91${clean10}`, `91${clean10}`, `0${clean10}`].filter(
        Boolean
      )
    ),
  ];
};

// Track which logged-in user initiated a Shiprocket checkout order_id (TTL 2 hours)
const checkoutInitiatorBySrOrderId = new Map();
const rememberCheckoutInitiator = (srOrderId, user) => {
  if (!srOrderId || !user?._id) return;
  const now = Date.now();
  // Prune stale entries
  for (const [key, entry] of checkoutInitiatorBySrOrderId.entries()) {
    if (now - entry.ts > 2 * 60 * 60 * 1000) {
      checkoutInitiatorBySrOrderId.delete(key);
    }
  }
  checkoutInitiatorBySrOrderId.set(String(srOrderId), {
    userId: String(user._id),
    uniqueId: user.unique_id || "",
    ts: now,
  });
};

const resolveOrderOwnerUser = async (srResult, explicitUser = null) => {
  if (explicitUser?._id) {
    return explicitUser;
  }

  const initiator =
    checkoutInitiatorBySrOrderId.get(String(srResult?.order_id || "")) ||
    checkoutInitiatorBySrOrderId.get(String(srResult?.fastrr_order_id || ""));
  if (initiator?.userId && mongoose.Types.ObjectId.isValid(initiator.userId)) {
    const initiatorUser = await User.findById(initiator.userId);
    if (initiatorUser) return initiatorUser;
  }

  const addr = srResult?.shipping_address || {};
  const rawPhone = srResult?.phone || addr.phone || "";
  const phone10 = normalizePhone10(rawPhone);
  const email = srResult?.email || addr.email || "";
  const normalizedEmail = email ? email.toLowerCase().trim() : "";
  const isRealEmail =
    normalizedEmail &&
    !normalizedEmail.endsWith("@fastrr.com") &&
    !normalizedEmail.endsWith("@trivoxotoys.com") &&
    !normalizedEmail.endsWith("@dummy.com");

  let user = null;
  if (phone10) {
    user = await User.findOne({ phone: { $in: buildPhoneVariants(phone10) } });
  }

  // Only fall back to email if there is NO phone number on the order, and the matched user has no conflicting phone
  if (!user && !phone10 && isRealEmail) {
    const emailUser = await User.findOne({ email: normalizedEmail });
    if (emailUser && !emailUser.phone) {
      user = emailUser;
    }
  }

  // Auto-create isolated user for a verified phone order if none exists yet
  if (!user && phone10 && phone10.length >= 10) {
    const customerName =
      [addr.first_name, addr.last_name].filter(Boolean).join(" ").trim() || "Trivoxo Customer";
    let finalEmail = isRealEmail ? normalizedEmail : `${phone10}@trivoxotoys.com`;
    const emailExists = await User.findOne({ email: finalEmail });
    if (emailExists) {
      finalEmail = `${phone10}-${Date.now()}@trivoxotoys.com`;
    }
    try {
      user = await User.create({
        full_name: customerName,
        email: finalEmail,
        phone: phone10,
        password: crypto.randomBytes(16).toString("hex"),
        address: [addr.line1, addr.line2, addr.landmark].filter(Boolean).join(", "),
        city: addr.city || "",
        state: addr.state || "",
        pincode: addr.pincode || "",
      });
    } catch (createErr) {
      // Handle concurrent webhook/sync race safely
      user = await User.findOne({ phone: { $in: buildPhoneVariants(phone10) } });
    }
  }

  if (user && !user.unique_id) {
    await user.save();
  }
  return user;
};

const callShiprocketCheckoutApi = async (url, payload) => {
  const { apiKey, secretKey } = getShiprocketCredentials();
  if (!apiKey || !secretKey) {
    throw new Error("Shiprocket credentials missing in .env");
  }

  const rawBody = JSON.stringify(payload);
  const hmac = crypto
    .createHmac("sha256", secretKey)
    .update(rawBody)
    .digest("base64");

  const response = await axios.post(url, rawBody, {
    headers: {
      "X-Api-Key": apiKey,
      "X-Api-HMAC-SHA256": hmac,
      "Content-Type": "application/json",
    },
  });
  return response.data;
};

export const buildProductLookupMap = async () => {
  const products = await Product.find({})
    .select("_id name price image images sku stock in_stock shiprocketVariantId")
    .lean();
  const map = new Map();
  for (const p of products) {
    const variantId = convertToNumericId(p.shiprocketVariantId || p._id, "-variant");
    const numericId = convertToNumericId(p._id);
    if (variantId) map.set(String(variantId), p);
    if (numericId) map.set(String(numericId), p);
    if (p.sku) map.set(String(p.sku), p);
    map.set(String(p._id), p);
  }
  return map;
};

const enrichShiprocketOrder = (srResult, productMap, dbOrderBySrId = new Map()) => {
  if (!srResult) return null;

  const rawItems = srResult.cart_data?.items || srResult.items || srResult.products || [];
  const enrichedItems = rawItems.map((item) => {
    const vid = String(item.variant_id || item.product_id || item.sku || "");
    const prod = productMap.get(vid);
    const prodNumericId = prod ? String(convertToNumericId(prod._id)) : vid;
    return {
      ...item,
      variant_id: vid,
      product_id: prodNumericId,
      name: item.name || item.title || prod?.name || "Toy Product",
      image: item.image || item.image_url || prod?.image || prod?.images?.[0] || "",
      quantity: Number(item.quantity || item.qty || 1),
      price: Number(item.price ?? prod?.price ?? 0),
    };
  });

  const dbMatch =
    dbOrderBySrId.get(String(srResult.order_id || "")) ||
    dbOrderBySrId.get(String(srResult.fastrr_order_id || "")) ||
    dbOrderBySrId.get(String(srResult.platform_order_id || ""));

  return {
    ...srResult,
    cart_data: {
      ...(srResult.cart_data || {}),
      items: enrichedItems,
    },
    items: enrichedItems,
    db_id: dbMatch?._id ? String(dbMatch._id) : undefined,
    db_order_number: dbMatch?.order_number || undefined,
    db_status: dbMatch?.status || undefined,
    awb_code: dbMatch?.awb_code || srResult.awb_code || "",
    tracking_url: dbMatch?.tracking_url || srResult.tracking_url || "",
  };
};

export const fetchEnrichedShiprocketOrderDetails = async (orderId, productMap = null) => {
  const data = await callShiprocketCheckoutApi(
    "https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details",
    {
      order_id: String(orderId),
      timestamp: new Date().toISOString(),
    }
  );
  const result = data?.result || data?.data || data;
  if (!result || !result.order_id) return data;

  const pMap = productMap || (await buildProductLookupMap());
  const dbMatch = await Order.findOne({
    $or: [
      { shiprocket_order_id: String(result.order_id) },
      ...(result.fastrr_order_id ? [{ shiprocket_order_id: String(result.fastrr_order_id) }] : []),
      { order_number: String(result.order_id) },
    ],
  }).lean();

  const dbMap = new Map();
  if (dbMatch) {
    if (dbMatch.shiprocket_order_id) dbMap.set(String(dbMatch.shiprocket_order_id), dbMatch);
    if (dbMatch.order_number) dbMap.set(String(dbMatch.order_number), dbMatch);
  }

  const enriched = enrichShiprocketOrder(result, pMap, dbMap);
  return {
    ...data,
    result: enriched,
  };
};

export const findShiprocketOrderByAnyId = async (orderNumber) => {
  const target = String(orderNumber || "").trim();
  if (!target) return null;

  const productMap = await buildProductLookupMap();

  // 1. Direct details lookup (works for Shiprocket order_id like 6a31898de9e5cb6e08315815)
  try {
    const direct = await fetchEnrichedShiprocketOrderDetails(target, productMap);
    if (direct?.ok && direct?.result?.order_id) {
      return direct.result;
    }
  } catch {
    // Not a direct Shiprocket order_id; continue searching list (e.g. fastrr_order_id)
  }

  // 2. Fallback: scan recent orders list and match fastrr_order_id / platform_order_id
  try {
    const listData = await callShiprocketCheckoutApi(
      "https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details/list",
      {
        startDate: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString(),
        endDate: new Date().toISOString(),
        timestamp: new Date().toISOString(),
        status: "SUCCESS",
        limit: 200,
        page: 0,
      }
    );
    const rows = listData?.result?.data || [];
    for (let i = 0; i < rows.length; i += 8) {
      const batch = rows.slice(i, i + 8);
      const detailsList = await Promise.all(
        batch.map(async (row) => {
          try {
            const d = await fetchEnrichedShiprocketOrderDetails(row.id, productMap);
            return d?.result || null;
          } catch {
            return null;
          }
        })
      );
      const match = detailsList.find(
        (r) =>
          r &&
          (String(r.fastrr_order_id || "").toLowerCase() === target.toLowerCase() ||
            String(r.platform_order_id || "").toLowerCase() === target.toLowerCase() ||
            String(r.order_id || "").toLowerCase() === target.toLowerCase())
      );
      if (match) return match;
    }
  } catch (err) {
    console.warn("Shiprocket list fallback search failed:", err.message);
  }

  return null;
};

const STOCK_SYNC_CUTOFF = new Date("2026-12-02T18:00:00.000Z");

const upsertShiprocketOrderToDb = async (srResult, productMap, options = {}) => {
  if (!srResult || !srResult.order_id) return null;

  const resolvedUser = await resolveOrderOwnerUser(srResult, options.explicitUser || null);

  const existing = await Order.findOne({
    $or: [
      { shiprocket_order_id: String(srResult.order_id) },
      ...(srResult.fastrr_order_id ? [{ order_number: String(srResult.fastrr_order_id) }] : []),
      { order_number: String(srResult.order_id) },
    ],
  });

  if (existing) {
    // Only bind owner if order did not already belong to a user
    if (!existing.user && resolvedUser) {
      existing.user = resolvedUser._id;
      existing.user_unique_id = resolvedUser.unique_id || "";
      await existing.save();
    } else if (existing.user && !existing.user_unique_id && resolvedUser && String(existing.user) === String(resolvedUser._id)) {
      existing.user_unique_id = resolvedUser.unique_id || "";
      await existing.save();
    }
    if (options.deductIfEligible && !existing.stock_deducted && existing.status !== "Cancelled" && existing.status !== "Returned") {
      const createdTime = new Date(srResult.order_created_date || existing.createdAt || 0);
      if (createdTime >= STOCK_SYNC_CUTOFF) {
        await deductStockForOrder(existing._id);
      }
    }
    return existing;
  }

  const addr = srResult.shipping_address || {};
  const customerName =
    [addr.first_name, addr.last_name].filter(Boolean).join(" ").trim() || "Customer";
  const phone = normalizePhone10(srResult.phone || addr.phone || "");
  const email = srResult.email || addr.email || (phone ? `${phone}@fastrr.com` : "no-email@trivoxotoys.com");

  const user = resolvedUser;

  const rawItems = srResult.items || srResult.cart_data?.items || [];
  const mappedItems = rawItems.map((it) => {
    const vid = String(it.variant_id || it.product_id || "");
    const prod = productMap.get(vid);
    return {
      product: prod?._id || null,
      name: it.name || prod?.name || "Toy Product",
      quantity: Number(it.quantity || it.qty || 1),
      price: Number(it.price ?? prod?.price ?? 0),
      image: it.image || prod?.image || prod?.images?.[0] || "",
    };
  });

  const paymentType = String(srResult.payment_type || "PREPAID");
  const isPaid = String(srResult.payment_status || "").toLowerCase() === "success";
  const srStatusUpper = String(srResult.status || "").toUpperCase();
  const mappedStatus = srStatusUpper === "FAILED" ? "Cancelled" : srStatusUpper === "SUCCESS" ? "Processing" : "Placed";

  const orderDoc = await Order.create({
    order_number: String(srResult.fastrr_order_id || srResult.order_id),
    customer_name: customerName,
    customer_email: email,
    customer_phone: phone || srResult.phone || "",
    shipping_address: {
      address: [addr.line1, addr.line2, addr.landmark].filter(Boolean).join(", "),
      city: addr.city || "",
      state: addr.state || "",
      pincode: addr.pincode || "",
    },
    items: mappedItems,
    subtotal: Number(srResult.subtotal_price ?? srResult.total_amount_payable ?? 0),
    shipping: Number(srResult.shipping_charges ?? 0),
    cod_charge: Number(srResult.cod_charges ?? 0),
    discount: Number(srResult.total_discount ?? 0),
    total: Number(srResult.total_amount_payable ?? srResult.subtotal_price ?? 0),
    payment_method: paymentType.toLowerCase() === "cash_on_delivery" ? "cod" : "prepaid",
    status: mappedStatus,
    isPaid,
    paidAt: isPaid ? new Date(srResult.order_created_date || Date.now()) : null,
    user: user ? user._id : null,
    user_unique_id: user?.unique_id || "",
    shiprocket_order_id: String(srResult.order_id),
    createdAt: srResult.order_created_date ? new Date(srResult.order_created_date) : new Date(),
  });

  const createdTime = new Date(srResult.order_created_date || orderDoc.createdAt || 0);
  const paymentSatisfied =
    paymentType.toLowerCase() === "cash_on_delivery" || isPaid;
  if (
    srStatusUpper === "SUCCESS" &&
    paymentSatisfied &&
    (options.forceDeductStock || createdTime >= STOCK_SYNC_CUTOFF)
  ) {
    await deductStockForOrder(orderDoc._id);
  }

  return orderDoc;
};

// ====================================================
// CONFIRM SHIPROCKET ORDER AFTER PAYMENT
// POST /api/shiprocket/confirm-order
// ====================================================
export const confirmShiprocketOrder = async (req, res) => {
  try {
    const rawOrderId = String(req.body?.order_id || req.body?.orderId || "").trim();
    if (!rawOrderId) {
      await syncRecentShiprocketOrders();
      return res.json({ ok: true, syncedRecent: true });
    }

    const productMap = await buildProductLookupMap();
    const detailResp = await callShiprocketCheckoutApi(
      "https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details",
      { order_id: rawOrderId, timestamp: new Date().toISOString() }
    );
    const result = detailResp?.result || detailResp?.data;

    if (!result || !result.order_id) {
      return res.status(404).json({ ok: false, message: "Shiprocket order not found" });
    }

    const srStatusUpper = String(result.status || "").toUpperCase();
    const isCod = String(result.payment_type || "").toUpperCase() === "CASH_ON_DELIVERY";
    const isPaid = String(result.payment_status || "").toLowerCase() === "success";

    if (srStatusUpper !== "SUCCESS" || (!isCod && !isPaid)) {
      return res.json({
        ok: true,
        confirmed: false,
        status: result.status,
        payment_status: result.payment_status,
      });
    }

    const orderDoc = await upsertShiprocketOrderToDb(result, productMap, {
      forceDeductStock: true,
      deductIfEligible: true,
      explicitUser: req.user || null,
    });

    if (orderDoc && !orderDoc.stock_deducted && orderDoc.status !== "Cancelled" && orderDoc.status !== "Returned") {
      await deductStockForOrder(orderDoc._id);
    }

    const refreshed = orderDoc ? await Order.findById(orderDoc._id).lean() : null;
    return res.json({
      ok: true,
      confirmed: true,
      stockDeducted: Boolean(refreshed?.stock_deducted),
      order: refreshed,
    });
  } catch (err) {
    console.error("confirmShiprocketOrder error:", err.response?.data || err.message);
    return res.status(500).json({ message: err.message || "Failed to confirm order" });
  }
};

let lastShiprocketSyncAt = 0;
export const syncRecentShiprocketOrders = async () => {
  const nowMs = Date.now();
  if (nowMs - lastShiprocketSyncAt < 20000) return;
  lastShiprocketSyncAt = nowMs;

  try {
    const listData = await callShiprocketCheckoutApi(
      "https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details/list",
      {
        startDate: new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString(),
        endDate: new Date(nowMs).toISOString(),
        timestamp: new Date(nowMs).toISOString(),
        status: "SUCCESS",
        limit: 50,
        page: 0,
      }
    );
    const rows = Array.isArray(listData?.result?.data) ? listData.result.data : [];
    if (!rows.length) return;

    const productMap = await buildProductLookupMap();
    for (let i = 0; i < rows.length; i += 8) {
      const batch = rows.slice(i, i + 8);
      await Promise.all(
        batch.map(async (row) => {
          try {
            const detailResp = await callShiprocketCheckoutApi(
              "https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details",
              { order_id: String(row.id), timestamp: new Date().toISOString() }
            );
            const result = detailResp?.result || detailResp?.data;
            if (result?.order_id) {
              await upsertShiprocketOrderToDb(result, productMap, { deductIfEligible: true });
            }
          } catch {
            // Ignore individual item fetch errors
          }
        })
      );
    }
  } catch (err) {
    console.warn("Shiprocket background sync skipped:", err.message);
  }
};

// ====================================================
// ORDER DETAILS API
// POST /api/shiprocket/order-details
// Proxies: POST https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details
// ====================================================
export const getOrderDetails = async (req, res) => {
  try {
    const orderId = req.body.order_id || req.body.orderId;
    if (!orderId) {
      return res.status(400).json({ message: "order_id is required" });
    }

    const enrichedData = await fetchEnrichedShiprocketOrderDetails(orderId);
    const result = enrichedData?.result || enrichedData?.data;

    if (req.user && req.user.role !== "admin" && result) {
      const userPhone10 = normalizePhone10(req.user.phone);
      if (!userPhone10) {
        return res.status(403).json({ message: "Please login with your phone number to view orders." });
      }
      const dbOrder = await Order.findOne({
        $or: [
          { shiprocket_order_id: String(result.order_id || orderId) },
          ...(result.fastrr_order_id ? [{ order_number: String(result.fastrr_order_id) }] : []),
          { order_number: String(orderId) },
        ],
      }).lean();

      if (dbOrder?.user) {
        if (String(dbOrder.user) !== String(req.user._id)) {
          return res.status(403).json({ message: "Not authorized to view this order" });
        }
      } else {
        const orderPhone10 = normalizePhone10(result.phone || result.shipping_address?.phone);
        if (!orderPhone10 || orderPhone10 !== userPhone10) {
          return res.status(403).json({ message: "Not authorized to view this order" });
        }
      }
    }

    res.json(enrichedData);
  } catch (err) {
    console.error("Shiprocket order-details error:", err.response?.data || err.message);
    res.status(err.response?.status || 500).json(
      err.response?.data || { message: err.message || "Order details fetch failed" }
    );
  }
};

// ====================================================
// ORDER LIST API
// POST /api/shiprocket/order-list
// Proxies: POST https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details/list
//          and enriches each order via custom-platform-order/details + local MongoDB orders
// ====================================================
export const getOrderList = async (req, res) => {
  try {
    const isAdmin = req.user?.role === "admin";
    const status = req.body?.status;

    // Non-admin customers MUST be logged in with a verified phone number
    const cleanPhone10 = isAdmin
      ? normalizePhone10(req.body?.phone)
      : normalizePhone10(req.user?.phone);
    const targetUserId = isAdmin
      ? req.body?.userId
      : req.user?._id;
    const targetEmail = isAdmin ? req.body?.email : req.user?.email;

    if (!isAdmin && !cleanPhone10) {
      return res.status(403).json({
        message: "Please login with your phone number to view your orders.",
      });
    }

    const endDate = req.body.endDate || req.body.end_date || new Date().toISOString();
    const startDate =
      req.body.startDate ||
      req.body.start_date ||
      new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
    const limit = Math.min(250, Math.max(1, Number(req.body.limit ?? 200)));
    const page = Math.max(0, Number(req.body.page ?? 0));

    const listPayload = {
      startDate,
      endDate,
      timestamp: new Date().toISOString(),
      ...(status && status !== "ALL"
        ? { status }
        : status === "ALL"
        ? {}
        : { status: "SUCCESS" }),
      limit,
      page,
    };

    let srListRows = [];
    try {
      const listData = await callShiprocketCheckoutApi(
        "https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details/list",
        listPayload
      );
      srListRows = Array.isArray(listData?.result?.data)
        ? listData.result.data
        : Array.isArray(listData?.data)
        ? listData.data
        : [];
    } catch (srErr) {
      console.error("Shiprocket order-list API failed:", srErr.response?.data || srErr.message);
    }

    // Query ONLY orders strictly owned by this user ID (plus unowned legacy orders matching exact phone)
    const dbQueryOr = [];
    if (targetUserId && mongoose.Types.ObjectId.isValid(targetUserId)) {
      dbQueryOr.push({ user: targetUserId });
    }
    if (cleanPhone10) {
      const variants = buildPhoneVariants(cleanPhone10);
      if (isAdmin) {
        dbQueryOr.push({ customer_phone: { $in: variants } });
        dbQueryOr.push({ "shipping_address.phone": { $in: variants } });
      } else {
        dbQueryOr.push({ user: null, customer_phone: { $in: variants } });
        dbQueryOr.push({ user: null, "shipping_address.phone": { $in: variants } });
      }
    }
    if (isAdmin && targetEmail && !targetEmail.endsWith("@fastrr.com") && !targetEmail.endsWith("@trivoxotoys.com")) {
      dbQueryOr.push({ customer_email: targetEmail.toLowerCase().trim() });
    }

    const [productMap, localOrders, allSrMappedOrders] = await Promise.all([
      buildProductLookupMap(),
      dbQueryOr.length > 0
        ? Order.find({ $or: dbQueryOr }).sort({ createdAt: -1 }).lean()
        : isAdmin
          ? Order.find({}).sort({ createdAt: -1 }).lean()
          : Promise.resolve([]),
      Order.find({ shiprocket_order_id: { $nin: [null, ""] } })
        .select("_id order_number shiprocket_order_id user")
        .lean(),
    ]);

    const dbOrderBySrId = new Map();
    for (const o of localOrders) {
      if (o.shiprocket_order_id) dbOrderBySrId.set(String(o.shiprocket_order_id), o);
      if (o.order_number) dbOrderBySrId.set(String(o.order_number), o);
    }

    const srDbOwnerMap = new Map();
    for (const o of allSrMappedOrders) {
      if (o.shiprocket_order_id) srDbOwnerMap.set(String(o.shiprocket_order_id), o.user ? String(o.user) : null);
      if (o.order_number) srDbOwnerMap.set(String(o.order_number), o.user ? String(o.user) : null);
    }

    // Fetch full details for each Shiprocket order ID in batches of 8
    const detailedSrOrders = [];
    for (let i = 0; i < srListRows.length; i += 8) {
      const batch = srListRows.slice(i, i + 8);
      const batchResults = await Promise.all(
        batch.map(async (row) => {
          try {
            const detailResp = await callShiprocketCheckoutApi(
              "https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details",
              {
                order_id: String(row.id),
                timestamp: new Date().toISOString(),
              }
            );
            const result = detailResp?.result || detailResp?.data;
            if (!result) return null;

            // Sync newly created Shiprocket orders to MongoDB and bind owner user
            const srIdStr = String(result.order_id || "");
            const fastrrIdStr = String(result.fastrr_order_id || "");
            let dbOrder =
              dbOrderBySrId.get(srIdStr) || (fastrrIdStr ? dbOrderBySrId.get(fastrrIdStr) : undefined);

            if (!dbOrder && !srDbOwnerMap.has(srIdStr) && String(result.status || "").toUpperCase() === "SUCCESS") {
              try {
                const synced = await upsertShiprocketOrderToDb(result, productMap, { deductIfEligible: true });
                if (synced) {
                  srDbOwnerMap.set(srIdStr, synced.user ? String(synced.user) : null);
                  if (fastrrIdStr) srDbOwnerMap.set(fastrrIdStr, synced.user ? String(synced.user) : null);
                  if (isAdmin || (synced.user && String(synced.user) === String(targetUserId))) {
                    dbOrderBySrId.set(srIdStr, synced);
                    if (fastrrIdStr) dbOrderBySrId.set(fastrrIdStr, synced);
                  }
                }
              } catch (syncErr) {
                console.warn("Shiprocket order auto-sync warning:", syncErr.message);
              }
            } else if (dbOrder && !dbOrder.stock_deducted && dbOrder.status !== "Cancelled" && dbOrder.status !== "Returned") {
              const createdTime = new Date(result.order_created_date || dbOrder.createdAt || 0);
              if (createdTime >= STOCK_SYNC_CUTOFF) {
                await deductStockForOrder(dbOrder._id);
              }
            }

            return enrichShiprocketOrder(result, productMap, dbOrderBySrId);
          } catch (err) {
            console.warn(`Order details fetch failed for ${row.id}:`, err.message);
            return null;
          }
        })
      );
      for (const item of batchResults) {
        if (item) detailedSrOrders.push(item);
      }
    }

    // Strict per-user isolation: show only orders owned by this user ID (or unowned matching exact phone)
    const filteredSrOrders = isAdmin && !cleanPhone10 && !targetUserId
      ? detailedSrOrders
      : detailedSrOrders.filter((o) => {
          const srId = String(o.order_id || "");
          const fastrrId = String(o.fastrr_order_id || "");
          const ownerId = srDbOwnerMap.has(srId)
            ? srDbOwnerMap.get(srId)
            : fastrrId && srDbOwnerMap.has(fastrrId)
              ? srDbOwnerMap.get(fastrrId)
              : undefined;

          if (ownerId) {
            return String(ownerId) === String(targetUserId);
          }

          if (!isAdmin) {
            const orderPhone10 = normalizePhone10(o.phone || o.shipping_address?.phone);
            return Boolean(cleanPhone10 && orderPhone10 && cleanPhone10 === orderPhone10);
          }

          const orderPhone10 = normalizePhone10(o.phone || o.shipping_address?.phone);
          return Boolean(cleanPhone10 && orderPhone10 && cleanPhone10 === orderPhone10);
        });

    // Track which local MongoDB orders are already represented by Shiprocket orders
    const representedDbIds = new Set();
    for (const sr of filteredSrOrders) {
      if (sr.db_id) representedDbIds.add(sr.db_id);
    }

    // Convert remaining local MongoDB orders (e.g. PayU / COD /checkout orders) into unified format
    const extraDbOrders = localOrders
      .filter((o) => !representedDbIds.has(String(o._id)))
      .map((o) => ({
        _id: String(o._id),
        order_id: o.shiprocket_order_id || o.order_number,
        order_number: o.order_number,
        fastrr_order_id: o.shiprocket_order_id || null,
        source_type: "store",
        status: o.status || "Placed",
        db_status: o.status || "Placed",
        payment_type: o.payment_method === "cod" ? "CASH_ON_DELIVERY" : "PREPAID",
        payment_method: o.payment_method || "cod",
        payment_status: o.isPaid ? "Success" : "Pending",
        isPaid: Boolean(o.isPaid),
        total_amount_payable: Number(o.total || 0),
        subtotal_price: Number(o.subtotal || 0),
        shipping_charges: Number(o.shipping || 0),
        cod_charges: Number(o.cod_charge || 0),
        total_discount: Number(o.discount || 0),
        phone: o.customer_phone || "",
        email: o.customer_email || "",
        customer_name: o.customer_name || "",
        shipping_address: o.shipping_address
          ? {
              first_name: o.customer_name || "",
              line1: o.shipping_address.address || "",
              city: o.shipping_address.city || "",
              state: o.shipping_address.state || "",
              pincode: o.shipping_address.pincode || "",
              phone: o.customer_phone || "",
            }
          : null,
        items: (o.items || []).map((it) => {
          const prod = productMap.get(String(it.product || ""));
          return {
            product_id: prod ? String(convertToNumericId(prod._id)) : String(it.product || ""),
            name: it.name || prod?.name || "Toy Product",
            quantity: Number(it.quantity || 1),
            price: Number(it.price || 0),
            image: it.image || prod?.image || "",
          };
        }),
        awb_code: o.awb_code || "",
        tracking_url: o.tracking_url || "",
        order_created_date: o.createdAt ? new Date(o.createdAt).toISOString() : new Date().toISOString(),
        createdAt: o.createdAt,
        db_id: String(o._id),
      }));

    const combinedOrders = [...filteredSrOrders, ...extraDbOrders].sort((a, b) => {
      const da = new Date(a.order_created_date || a.createdAt || 0).getTime();
      const db = new Date(b.order_created_date || b.createdAt || 0).getTime();
      return db - da;
    });

    res.json({
      ok: true,
      total: combinedOrders.length,
      orders: combinedOrders,
    });
  } catch (err) {
    console.error("Shiprocket order-list error:", err.response?.data || err.message);
    res.status(err.response?.status || 500).json(
      err.response?.data || { message: err.message || "Order list fetch failed" }
    );
  }
};

// ====================================================
// CANCEL SHIPROCKET ORDER API
// POST /api/shiprocket/cancel-order
// ====================================================
export const cancelShiprocketOrder = async (req, res) => {
  try {
    const rawOrderId = String(req.body?.order_id || req.body?.orderId || "").trim();
    const reason = String(req.body?.reason || "Cancelled by customer").trim();

    if (!rawOrderId) {
      return res.status(400).json({ message: "order_id is required" });
    }

    const orClauses = [
      { shiprocket_order_id: rawOrderId },
      { order_number: rawOrderId },
    ];
    if (mongoose.Types.ObjectId.isValid(rawOrderId)) {
      orClauses.push({ _id: rawOrderId });
    }

    let order = await Order.findOne({ $or: orClauses });
    let srDetails = null;

    if (!order) {
      const productMap = await buildProductLookupMap();
      srDetails = await findShiprocketOrderByAnyId(rawOrderId);
      if (!srDetails) {
        return res.status(404).json({ message: "Order not found" });
      }
      order = await upsertShiprocketOrderToDb(srDetails, productMap, { deductIfEligible: true });
    }

    // Verify ownership unless admin (strict user._id check first; phone fallback only if order has no user assigned)
    if (req.user && req.user.role !== "admin") {
      if (order.user) {
        if (order.user.toString() !== req.user._id.toString()) {
          return res.status(401).json({ message: "Not authorized to cancel this order" });
        }
      } else {
        const userPhone10 = normalizePhone10(req.user.phone);
        const orderPhone10 = normalizePhone10(
          order.customer_phone || srDetails?.phone || srDetails?.shipping_address?.phone
        );
        if (!userPhone10 || !orderPhone10 || userPhone10 !== orderPhone10) {
          return res.status(401).json({ message: "Not authorized to cancel this order" });
        }
      }
    }

    const currentStatus = String(order.status || "").toLowerCase();
    if (currentStatus === "delivered") {
      return res.status(400).json({ message: "Delivered orders cannot be cancelled" });
    }
    if (currentStatus === "cancelled") {
      const restoredAlready = await restoreStockForOrder(order._id);
      return res.json({
        ok: true,
        message: "Order is already cancelled",
        stockRestored: restoredAlready,
        order,
      });
    }

    order.status = "Cancelled";
    order.cancel_reason = reason;
    order.cancelled_at = new Date();

    // If prepaid & paid Shiprocket order, attempt refund initiation (non-fatal if gateway handles separately)
    let refundResponse = null;
    if (order.isPaid && order.shiprocket_order_id) {
      try {
        refundResponse = await callShiprocketCheckoutApi(
          "https://checkout-api.shiprocket.com/api/v1/external/refund/initiate",
          {
            order_id: order.shiprocket_order_id,
            amount: Number(order.total || 0),
            reason,
            timestamp: new Date().toISOString(),
          }
        );
        order.refund_status = "Initiated";
      } catch (refundErr) {
        console.warn("Shiprocket auto-refund note:", refundErr.response?.data || refundErr.message);
        order.refund_status = order.refund_status || "Pending";
      }
    }

    const savedOrder = await order.save();
    const stockRestored = await restoreStockForOrder(savedOrder._id);

    res.json({
      ok: true,
      message: stockRestored
        ? "Order cancelled and product stock restored"
        : "Order cancelled successfully",
      stockRestored,
      refundResponse,
      order: savedOrder,
    });
  } catch (err) {
    console.error("Cancel Shiprocket order error:", err.response?.data || err.message);
    res.status(500).json({ message: err.message || "Failed to cancel order" });
  }
};

// ====================================================
// REFUND REPORT API
// POST /api/shiprocket/refund-report
// Proxies: POST https://checkout-api.shiprocket.com/api/v1/external/refund/reports
// ====================================================
export const refundReport = async (req, res) => {
  try {
    const { apiKey, secretKey } = getShiprocketCredentials();

    if (!apiKey || !secretKey) {
      return res.status(500).json({ message: "Shiprocket credentials missing in .env" });
    }

    const payload = req.body || {};
    const rawBody = JSON.stringify(payload);

    const hmac = crypto
      .createHmac("sha256", secretKey)
      .update(rawBody)
      .digest("base64");

    const response = await axios.post(
      "https://checkout-api.shiprocket.com/api/v1/external/refund/reports",
      rawBody,
      {
        headers: {
          "X-Api-Key": apiKey,
          "X-Api-HMAC-SHA256": hmac,
          "Content-Type": "application/json",
        },
      }
    );

    if (req.user && req.user.role !== "admin") {
      const userPhone10 = normalizePhone10(req.user.phone);
      const phoneVariants = buildPhoneVariants(userPhone10);
      const userOrders = await Order.find({
        $or: [
          { user: req.user._id },
          ...(phoneVariants.length ? [{ user: null, customer_phone: { $in: phoneVariants } }] : []),
        ],
      })
        .select("order_number shiprocket_order_id")
        .lean();

      const allowedOrderIds = new Set();
      for (const o of userOrders) {
        if (o.shiprocket_order_id) allowedOrderIds.add(String(o.shiprocket_order_id));
        if (o.order_number) allowedOrderIds.add(String(o.order_number));
      }

      const data = response.data;
      if (Array.isArray(data)) {
        return res.json(data.filter((r) => allowedOrderIds.has(String(r.order_id || ""))));
      }
      if (Array.isArray(data?.data)) {
        return res.json({
          ...data,
          data: data.data.filter((r) => allowedOrderIds.has(String(r.order_id || ""))),
        });
      }
      if (Array.isArray(data?.reports)) {
        return res.json({
          ...data,
          reports: data.reports.filter((r) => allowedOrderIds.has(String(r.order_id || ""))),
        });
      }
      return res.json({ data: [] });
    }

    res.json(response.data);
  } catch (err) {
    console.error("Shiprocket refund-report error:", err.response?.data || err.message);
    res.status(err.response?.status || 500).json(
      err.response?.data || { message: "Refund report fetch failed" }
    );
  }
};

// ====================================================
// ORDER WEBHOOK
// POST /api/shiprocket/order-webhook
// ====================================================
export const orderWebhook = async (req, res) => {
  try {
    const payload = req.body;
    console.log("========== SHIPROCKET ORDER WEBHOOK START ==========");
    console.log("PAYLOAD RECEIVED:", JSON.stringify(payload, null, 2));

    const phone = payload.customer_phone || payload.phone || 
                  (payload.customer && payload.customer.phone) || 
                  (payload.shipping_address && payload.shipping_address.phone);
    const email = payload.customer_email || payload.email || (payload.customer && payload.customer.email);
    const name = payload.customer_name || (payload.shipping_address && payload.shipping_address.fullName) || 
                 payload.name || (payload.customer && ((payload.customer.first_name || "") + " " + (payload.customer.last_name || "")).trim());

    let user = null;

    if (phone) {
      const formattedPhone = normalizePhone10(phone) || String(phone).trim();
      const phoneVariants = buildPhoneVariants(formattedPhone);

      user = await User.findOne({ phone: { $in: phoneVariants } });

      if (!user) {
        console.log(`User not found for phone ${formattedPhone}. Creating a new user automatically.`);
        const secureRandomPassword = crypto.randomBytes(16).toString("hex");
        let finalEmail = email ? email.toLowerCase().trim() : `${formattedPhone}@trivoxotoys.com`;

        // Ensure email uniqueness
        const emailExists = await User.findOne({ email: finalEmail });
        if (emailExists) {
          finalEmail = `${formattedPhone}-${Date.now()}@trivoxotoys.com`;
        }

        user = await User.create({
          full_name: name || "Customer",
          email: finalEmail,
          phone: formattedPhone,
          password: secureRandomPassword,
          address: (payload.shipping_address?.address1 || payload.shipping_address?.address || ""),
          city: payload.shipping_address?.city || "",
          state: payload.shipping_address?.province || payload.shipping_address?.state || "",
          pincode: payload.shipping_address?.zip || payload.shipping_address?.pincode || "",
        });
      }
    } else if (email) {
      const finalEmail = email.toLowerCase().trim();
      user = await User.findOne({ email: finalEmail });

      if (!user) {
        console.log(`User not found for email ${finalEmail}. Creating a new user automatically.`);
        const secureRandomPassword = crypto.randomBytes(16).toString("hex");
        user = await User.create({
          full_name: name || "Customer",
          email: finalEmail,
          password: secureRandomPassword,
          address: (payload.shipping_address?.address1 || payload.shipping_address?.address || ""),
          city: payload.shipping_address?.city || "",
          state: payload.shipping_address?.province || payload.shipping_address?.state || "",
          pincode: payload.shipping_address?.zip || payload.shipping_address?.pincode || "",
        });
      }
    }
    if (user && !user.unique_id) {
      await user.save();
    }

    // Shopify-emulated payload mapping for Order schema compatibility
    let order_number = payload.order_number || payload.name || (payload.id && payload.id.toString());
    if (!order_number) {
      order_number = "ORD" + Date.now();
    }

    let customer_name = name || "Customer";
    let customer_email = email || "no-email@dummy.com";

    // Shipping address mapping
    let shipping_address = {
      address: payload.shipping_address?.address || "",
      city: payload.shipping_address?.city || "",
      state: payload.shipping_address?.state || "",
      pincode: payload.shipping_address?.pincode || "",
    };
    if (payload.shipping_address && (payload.shipping_address.address1 || payload.shipping_address.address2)) {
      shipping_address = {
        address: [payload.shipping_address.address1, payload.shipping_address.address2].filter(Boolean).join(", "),
        city: payload.shipping_address.city || "",
        state: payload.shipping_address.province || payload.shipping_address.state || "",
        pincode: payload.shipping_address.zip || payload.shipping_address.pincode || "",
      };
    }

    // Items mapping
    let items = [];
    const rawItems = payload.items || payload.line_items || [];
    for (const item of rawItems) {
      const sku = item.sku || item.product_id;
      let product_id = null;
      let itemImage = item.image || (item.image && item.image.src) || "";

      if (sku && mongoose.Types.ObjectId.isValid(sku)) {
        product_id = sku;
      } else {
        const foundProd = await Product.findOne({
          $or: [
            { name: item.name || item.title },
            { sku },
            { shiprocketVariantId: sku }
          ]
        });
        if (foundProd) {
          product_id = foundProd._id;
          if (!itemImage && foundProd.image) {
            itemImage = foundProd.image;
          }
        }
      }

      items.push({
        product: product_id,
        name: item.name || item.title || "",
        quantity: item.quantity || item.qty || 1,
        price: Number(item.price) || 0,
        image: itemImage,
      });
    }

    const subtotal = Number(payload.subtotal || payload.subtotal_price || payload.total_line_items_price || 0);
    const shipping = Number(payload.shipping || payload.total_shipping_price_set?.shop_money?.amount || 0);
    const cod_charge = Number(payload.cod_charge || 0);
    const discount = Number(payload.discount || payload.total_discounts || 0);
    const total = Number(payload.total || payload.total_price || 0);
    const payment_method = payload.payment_method || payload.gateway || (payload.payment_gateway_names && payload.payment_gateway_names[0]) || "prepaid";
    
    let rawStatus = payload.status || "Placed";
    // Normalize status into capitalization required by enum: [Placed, Processing, Shipped, Delivered, Cancelled, Return Requested, Returned]
    const validStatuses = ["Placed", "Processing", "Shipped", "Delivered", "Cancelled", "Return Requested", "Returned"];
    let status = "Placed";
    const foundStatus = validStatuses.find(s => s.toLowerCase() === rawStatus.toLowerCase());
    if (foundStatus) {
      status = foundStatus;
    } else {
      // mapping standard keywords
      const lowerStatus = rawStatus.toLowerCase();
      if (lowerStatus.includes("deliver")) status = "Delivered";
      else if (lowerStatus.includes("ship") || lowerStatus.includes("transit") || lowerStatus.includes("dispatch")) status = "Shipped";
      else if (lowerStatus.includes("process") || lowerStatus.includes("confirm") || lowerStatus.includes("pack")) status = "Processing";
      else if (lowerStatus.includes("cancel")) status = "Cancelled";
      else if (lowerStatus.includes("return") && lowerStatus.includes("request")) status = "Return Requested";
      else if (lowerStatus.includes("return")) status = "Returned";
    }

    const mappedOrder = {
      order_number,
      customer_name,
      customer_email,
      customer_phone: phone,
      shipping_address,
      items,
      subtotal,
      shipping,
      cod_charge,
      discount,
      total,
      payment_method,
      status,
      isPaid: payload.isPaid || (payload.financial_status === "paid") || false,
      paidAt: payload.paidAt || (payload.financial_status === "paid" ? Date.now() : null),
      payment_id: payload.payment_id || payload.gateway || null,
      user: user ? user._id : null,
      user_unique_id: user?.unique_id || "",
      shiprocket_order_id: payload.shiprocket_order_id || payload.order_id || payload.id || null,
      shipment_id: payload.shipment_id || null,
      awb_code: payload.awb_code || null,
      tracking_url: payload.tracking_url || null,
    };

    const existingOrder = await Order.findOne({
      $or: [
        ...(mappedOrder.shiprocket_order_id ? [{ shiprocket_order_id: String(mappedOrder.shiprocket_order_id) }] : []),
        { order_number },
      ],
    });

    const createdOrder = existingOrder
      ? await Order.findByIdAndUpdate(existingOrder._id, { $set: mappedOrder }, { new: true })
      : await Order.create(mappedOrder);

    const isCodPayment =
      String(createdOrder.payment_method || "").toLowerCase().includes("cod") ||
      String(createdOrder.payment_method || "").toLowerCase().includes("cash_on_delivery");

    if (createdOrder.status === "Cancelled" || createdOrder.status === "Returned") {
      await restoreStockForOrder(createdOrder._id);
    } else if (createdOrder.isPaid || isCodPayment) {
      await deductStockForOrder(createdOrder._id);
    }

    console.log("Synced order successfully in database:", createdOrder._id);
    console.log("========== SHIPROCKET ORDER WEBHOOK END ==========");

    res.sendStatus(200);
  } catch (error) {
    console.error("Order webhook error:", error);
    res.status(500).send("Internal Server Error");
  }
};