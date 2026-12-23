import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Package,
  RefreshCw,
  ChevronRight,
  ChevronDown,
  FileText,
  RotateCcw,
  Clock,
  CheckCircle,
  XCircle,
  Truck,
  AlertCircle,
  ArrowLeft,
  Search,
  MapPin,
  Calendar,
} from "lucide-react";
import { useAuth } from "@/store/auth";
import api from "@/services/api";
import { toast } from "sonner";
import { resolveImage } from "@/data/products";
import ShiprocketLoginButton from "@/components/ShiprocketLoginButton";

export const Route = createFileRoute("/my-orders")({
  head: () => ({ meta: [{ title: "My Orders — Trivoxo Toys" }] }),
  component: MyOrdersPage,
});

type OrderItem = {
  name: string;
  quantity: number;
  price: number;
  image?: string;
  product: string;
};

type MyOrder = {
  _id: string;
  db_id?: string;
  order_number: string;
  fastrr_order_id?: string | null;
  status:
    | "placed"
    | "processing"
    | "shipped"
    | "delivered"
    | "cancelled"
    | "return requested"
    | "returned";
  total: number;
  subtotal?: number;
  shipping_charges?: number;
  cod_charges?: number;
  total_discount?: number;
  createdAt: string;
  edd?: string | null;
  shipping_plan?: string | null;
  payment_method: string;
  payment_status?: string;
  isPaid?: boolean;
  refund_status?: string;
  shiprocket_status?: string;
  shiprocket_awb?: string;
  tracking_url?: string;
  shipping_address?: {
    name?: string;
    line1?: string;
    line2?: string;
    city?: string;
    state?: string;
    pincode?: string;
    phone?: string;
  } | null;
  items: OrderItem[];
};

type RefundReport = {
  order_id?: string;
  refund_amount?: number;
  refund_status?: string;
  initiated_at?: string;
  completed_at?: string;
  [key: string]: any;
};

const STATUS_CONFIG: Record<string, { icon: React.ReactNode; label: string; colors: string }> = {
  placed: {
    icon: <Clock className="w-3.5 h-3.5" />,
    label: "Placed",
    colors: "bg-blue-50 text-blue-700 border-blue-200",
  },
  processing: {
    icon: <CheckCircle className="w-3.5 h-3.5" />,
    label: "Confirmed",
    colors: "bg-amber-50 text-amber-700 border-amber-200",
  },
  shipped: {
    icon: <Truck className="w-3.5 h-3.5" />,
    label: "Shipped",
    colors: "bg-violet-50 text-violet-700 border-violet-200",
  },
  delivered: {
    icon: <CheckCircle className="w-3.5 h-3.5" />,
    label: "Delivered",
    colors: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  cancelled: {
    icon: <XCircle className="w-3.5 h-3.5" />,
    label: "Cancelled",
    colors: "bg-rose-50 text-rose-700 border-rose-200",
  },
  "return requested": {
    icon: <RotateCcw className="w-3.5 h-3.5" />,
    label: "Return Requested",
    colors: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  returned: {
    icon: <AlertCircle className="w-3.5 h-3.5" />,
    label: "Returned",
    colors: "bg-slate-100 text-slate-600 border-slate-200",
  },
};

function mapStatus(srStatus?: string, dbStatus?: string): MyOrder["status"] {
  if (dbStatus) {
    const d = dbStatus.toLowerCase();
    if (d.includes("deliver")) return "delivered";
    if (d.includes("ship") || d.includes("transit") || d.includes("dispatch")) return "shipped";
    if (d.includes("process") || d.includes("confirm") || d.includes("pack")) return "processing";
    if (d.includes("cancel")) return "cancelled";
    if (d.includes("return") && d.includes("request")) return "return requested";
    if (d.includes("return")) return "returned";
    if (d.includes("placed")) return "placed";
  }

  const s = String(srStatus || "").toLowerCase();
  if (s.includes("deliver")) return "delivered";
  if (s.includes("ship") || s.includes("transit") || s.includes("dispatch")) return "shipped";
  if (s === "success" || s.includes("process") || s.includes("confirm") || s.includes("pack"))
    return "processing";
  if (s === "failed" || s.includes("cancel")) return "cancelled";
  if (s.includes("return") && s.includes("request")) return "return requested";
  if (s.includes("return")) return "returned";
  return "placed";
}

function mapOrderRecord(sr: any): MyOrder {
  const ref =
    sr.db_order_number ||
    sr.order_number ||
    sr.channel_order_id ||
    sr.reference_number ||
    sr.order_id?.toString() ||
    sr._id?.toString() ||
    "ORD";

  const rawItems = sr.items || sr.cart_data?.items || sr.products || sr.line_items || [];
  const mappedItems: OrderItem[] = rawItems.map((p: any) => ({
    name: p.name || p.title || "Toy Product",
    quantity: Number(p.quantity || p.qty || 1),
    price: Number(p.price || 0),
    image: p.image || p.image_url || p.image_src || "",
    product: String(p.product_id || p.product || p.variant_id || p.sku || ""),
  }));

  const addr = sr.shipping_address;
  const formattedAddress = addr
    ? {
        name: [addr.first_name, addr.last_name].filter(Boolean).join(" ").trim() || sr.customer_name || "",
        line1: addr.line1 || addr.address || "",
        line2: [addr.line2, addr.landmark].filter(Boolean).join(", "),
        city: addr.city || "",
        state: addr.state || "",
        pincode: addr.pincode || "",
        phone: addr.phone || sr.phone || "",
      }
    : null;

  const paymentStatus = sr.payment_status || (sr.isPaid ? "Success" : "Pending");
  const isPaid =
    Boolean(sr.isPaid) ||
    Boolean(sr.is_paid) ||
    String(paymentStatus).toLowerCase() === "success" ||
    String(paymentStatus).toLowerCase() === "paid";

  const itemsSum = mappedItems.reduce((acc, item) => acc + item.price * item.quantity, 0);

  return {
    _id: String(sr.order_id || sr._id || ref),
    db_id: sr.db_id || (sr.source_type === "store" ? String(sr._id) : undefined),
    order_number: String(ref),
    fastrr_order_id: sr.fastrr_order_id || null,
    status: mapStatus(sr.status || sr.current_status, sr.db_status),
    shiprocket_status: sr.status || sr.current_status || undefined,
    shiprocket_awb: sr.awb_code || sr.shipments?.[0]?.awb || "",
    tracking_url: sr.tracking_url || "",
    total: Number(sr.total_amount_payable ?? sr.total ?? sr.total_price ?? sr.order_total ?? itemsSum),
    subtotal: sr.subtotal_price != null ? Number(sr.subtotal_price) : undefined,
    shipping_charges: sr.shipping_charges != null ? Number(sr.shipping_charges) : undefined,
    cod_charges: sr.cod_charges != null ? Number(sr.cod_charges) : undefined,
    total_discount: sr.total_discount != null ? Number(sr.total_discount) : undefined,
    createdAt: sr.order_created_date || sr.createdAt || sr.created_at || sr.date || new Date().toISOString(),
    edd: sr.edd || null,
    shipping_plan: sr.shipping_plan || null,
    payment_method: sr.payment_type || sr.payment_method || "PREPAID",
    payment_status: paymentStatus,
    isPaid,
    refund_status: sr.refund_status,
    shipping_address: formattedAddress,
    items: mappedItems,
  };
}

function SimpleProgressBar({ status }: { status: string }) {
  const steps = ["placed", "processing", "shipped", "delivered"];
  const lower = status.toLowerCase();
  if (lower === "cancelled" || lower === "returned" || lower === "return requested") {
    return null;
  }
  const currentIdx = Math.max(0, steps.indexOf(lower));

  return (
    <div className="flex items-center gap-1.5 mt-3">
      {steps.map((step, i) => {
        const done = i <= currentIdx;
        return (
          <div key={step} className="flex items-center gap-1.5 flex-1">
            <div className={`h-1.5 flex-1 rounded-full ${done ? "bg-slate-900" : "bg-slate-200"}`} />
            {i < steps.length - 1 && (
              <div className={`size-2 rounded-full shrink-0 ${done ? "bg-slate-900" : "bg-slate-200"}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function MyOrdersPage() {
  const { user, hasPhoneLogin, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [activeTab, setActiveTab] = useState<"orders" | "refunds">("orders");
  const [orders, setOrders] = useState<MyOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [detailCache, setDetailCache] = useState<Record<string, MyOrder>>({});
  const [search, setSearch] = useState("");
  const [filterGroup, setFilterGroup] = useState<"all" | "active" | "delivered" | "cancelled">("all");

  const [refundReports, setRefundReports] = useState<RefundReport[]>([]);
  const [refundLoading, setRefundLoading] = useState(false);

  const load = useCallback(async () => {
    if (!user || !hasPhoneLogin) {
      setOrders([]);
      setDetailCache({});
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data: srData } = await api.post("/shiprocket/order-list", {
        status: "SUCCESS",
        limit: 200,
        page: 0,
      });

      const rawOrders = Array.isArray(srData)
        ? srData
        : srData?.orders || srData?.data?.orders || srData?.result?.data || srData?.data || [];

      setOrders(rawOrders.map(mapOrderRecord));
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Failed to load orders from Shiprocket");
    } finally {
      setLoading(false);
    }
  }, [user?._id, hasPhoneLogin]);

  const toggleDetails = async (order: MyOrder) => {
    if (expandedOrderId === order._id) {
      setExpandedOrderId(null);
      return;
    }
    setExpandedOrderId(order._id);

    if (!detailCache[order._id] && !order.order_number.startsWith("ORD")) {
      try {
        const { data } = await api.post("/shiprocket/order-details", {
          order_id: order._id,
          timestamp: new Date().toISOString(),
        });
        const result = data?.result || data?.data;
        if (result?.order_id) {
          setDetailCache((prev) => ({
            ...prev,
            [order._id]: mapOrderRecord(result),
          }));
        }
      } catch {
        // Keep summary details if refresh fails
      }
    }
  };

  const cancelOrder = async (o: MyOrder) => {
    if (!confirm("Cancel this order? Stock will be restored and any prepaid refund will be initiated.")) {
      return;
    }
    setCancellingId(o._id);
    try {
      await api.post("/shiprocket/cancel-order", {
        order_id: o._id,
        reason: "Cancelled by customer from My Orders",
      });
      toast.success("Order cancelled successfully!");
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["admin-products"] });
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      await load();
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Failed to cancel order");
    } finally {
      setCancellingId(null);
    }
  };

  const loadRefundReport = useCallback(async () => {
    if (!user || !hasPhoneLogin) {
      setRefundReports([]);
      return;
    }
    setRefundLoading(true);
    try {
      const { data } = await api.post("/shiprocket/refund-report", {});
      const reports = Array.isArray(data) ? data : data?.data || data?.reports || [];
      setRefundReports(reports);
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Failed to load refund reports");
    } finally {
      setRefundLoading(false);
    }
  }, [user?._id, hasPhoneLogin]);

  useEffect(() => {
    setOrders([]);
    setDetailCache({});
    setRefundReports([]);
    load();
  }, [load]);

  useEffect(() => {
    if (activeTab === "refunds" && hasPhoneLogin) loadRefundReport();
  }, [activeTab, hasPhoneLogin, loadRefundReport]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-400 font-medium">
        Loading...
      </div>
    );
  }

  if (!user || !hasPhoneLogin) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-10 text-center max-w-sm w-full">
          <div className="w-16 h-16 rounded-full bg-[#BFDDF0]/30 mx-auto flex items-center justify-center mb-4">
            <Package className="w-8 h-8 text-slate-600" />
          </div>
          <h2 className="font-bold text-lg text-slate-800 mb-2">Phone login required</h2>
          <p className="text-xs text-slate-400 mb-6">
            Login with your phone number to view, track, or cancel your personal orders.
          </p>
          <ShiprocketLoginButton
            buttonText="Login with Phone Number"
            className="w-full py-3.5 text-xs font-black tracking-widest uppercase rounded-full shadow-md bg-[#802a8f] hover:bg-[#802a8f]/90 text-white"
            onSuccess={load}
          />
        </div>
      </div>
    );
  }

  const filteredOrders = orders.filter((o) => {
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      o.order_number.toLowerCase().includes(q) ||
      (o.fastrr_order_id && o.fastrr_order_id.toLowerCase().includes(q)) ||
      o.items.some((i) => i.name.toLowerCase().includes(q));

    const st = o.status.toLowerCase();
    const matchGroup =
      filterGroup === "all" ||
      (filterGroup === "active" && ["placed", "processing", "shipped"].includes(st)) ||
      (filterGroup === "delivered" && st === "delivered") ||
      (filterGroup === "cancelled" && ["cancelled", "returned", "return requested"].includes(st));

    return matchSearch && matchGroup;
  });

  return (
    <div className="min-h-screen bg-[#F4F6F9] py-6 md:py-10">
      <div className="container mx-auto px-4 max-w-4xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate({ to: "/" })}
              className="p-2 rounded-xl bg-white border border-slate-100 hover:bg-slate-50 text-slate-600"
              aria-label="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-xl md:text-2xl font-black text-slate-900">My Orders</h1>
              <p className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                <span>Live Shiprocket orders & tracking</span>
                <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-bold">
                  ID: {user.unique_id || user._id}
                </span>
              </p>
            </div>
          </div>

          <button
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 px-3.5 py-2 bg-white rounded-xl border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Simple Filter & Search Bar */}
        <div className="bg-white rounded-2xl border border-slate-100 p-3.5 mb-5 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: `All (${orders.length})` },
                  { id: "active", label: "Active" },
                  { id: "delivered", label: "Delivered" },
                  { id: "cancelled", label: "Cancelled" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => {
                    setActiveTab("orders");
                    setFilterGroup(tab.id);
                  }}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                    activeTab === "orders" && filterGroup === tab.id
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
              <button
                onClick={() => setActiveTab("refunds")}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition inline-flex items-center gap-1 ${
                  activeTab === "refunds"
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                <FileText className="w-3 h-3" />
                Refunds
              </button>
            </div>
          </div>

          {activeTab === "orders" && (
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by Order ID or toy name..."
                className="w-full pl-9 pr-4 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-slate-400"
              />
            </div>
          )}
        </div>

        {/* Orders List */}
        {activeTab === "orders" && (
          <>
            {loading ? (
              <div className="bg-white rounded-2xl border border-slate-100 p-14 text-center">
                <div className="w-9 h-9 border-2 border-slate-200 border-t-slate-800 rounded-full animate-spin mx-auto mb-3" />
                <p className="text-sm text-slate-400 font-medium">Fetching your Shiprocket orders...</p>
              </div>
            ) : filteredOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-100 p-14 text-center">
                <Package className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <h3 className="font-bold text-base text-slate-800">
                  {orders.length === 0 ? "No orders placed yet" : "No matching orders"}
                </h3>
                <p className="text-xs text-slate-400 mt-1 mb-5">
                  {orders.length === 0
                    ? "Once you place an order, it will appear here with live tracking."
                    : "Try clearing your search or filter."}
                </p>
                {orders.length === 0 && (
                  <Link
                    to="/products"
                    className="inline-block bg-slate-900 text-white font-bold text-xs px-5 py-2.5 rounded-xl hover:bg-slate-800 transition"
                  >
                    Browse Toys
                  </Link>
                )}
              </div>
            ) : (
              <div className="space-y-3.5">
                {filteredOrders.map((baseOrder) => {
                  const o = detailCache[baseOrder._id] || baseOrder;
                  const lstatus = o.status.toLowerCase();
                  const canCancel =
                    lstatus !== "delivered" &&
                    lstatus !== "cancelled" &&
                    lstatus !== "returned" &&
                    lstatus !== "return requested";
                  const cfg = STATUS_CONFIG[lstatus] || STATUS_CONFIG["placed"];
                  const isExpanded = expandedOrderId === o._id;

                  return (
                    <div
                      key={o._id}
                      className="bg-white rounded-2xl border border-slate-100 shadow-xs overflow-hidden"
                    >
                      {/* Card Top */}
                      <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-black text-slate-900">
                            Order #{o.fastrr_order_id || o.order_number}
                          </div>
                          <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                            {new Date(o.createdAt).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                            {" · "}
                            {o.payment_method === "CASH_ON_DELIVERY" ? "Cash on Delivery" : "Prepaid"}
                            {" · "}
                            <span className={o.isPaid ? "text-emerald-600 font-bold" : "text-amber-600 font-bold"}>
                              {o.isPaid ? "Paid" : o.payment_status || "Pending"}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full border ${cfg.colors}`}
                          >
                            {cfg.icon}
                            {cfg.label}
                          </span>
                        </div>
                      </div>

                      {/* Items + Slim Progress */}
                      <div className="px-5 py-3">
                        <div className="divide-y divide-slate-50">
                          {o.items.map((it, idx) => (
                            <div
                              key={idx}
                              onClick={() =>
                                navigate({ to: "/track", search: { orderId: o.order_number } as any })
                              }
                              className="flex items-center gap-3.5 py-2.5 cursor-pointer hover:bg-slate-50/80 rounded-xl px-1 -mx-1 transition"
                            >
                              <img
                                src={it.image ? resolveImage(it.image) : "https://placehold.co/80x80?text=Toy"}
                                alt={it.name}
                                className="w-14 h-14 rounded-xl object-contain bg-white border border-slate-100 shrink-0 p-1"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="font-bold text-sm text-slate-800 truncate">{it.name}</div>
                                <div className="text-xs text-slate-400 mt-0.5">
                                  Qty: {it.quantity} × ₹{Number(it.price).toLocaleString("en-IN")}
                                </div>
                              </div>
                              <div className="text-sm font-black text-slate-900 flex items-center gap-1 shrink-0">
                                ₹{(it.quantity * it.price).toLocaleString("en-IN")}
                                <ChevronRight className="w-4 h-4 text-slate-300" />
                              </div>
                            </div>
                          ))}
                        </div>

                        <SimpleProgressBar status={o.status} />

                        {o.edd && lstatus !== "cancelled" && lstatus !== "delivered" && (
                          <div className="mt-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg">
                            <Calendar className="w-3.5 h-3.5" />
                            Estimated Delivery:{" "}
                            {new Date(o.edd).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </div>
                        )}
                      </div>

                      {/* Expandable Details */}
                      {isExpanded && (
                        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 grid sm:grid-cols-2 gap-3 text-xs">
                          {o.shipping_address && (
                            <div className="bg-white rounded-xl p-3 border border-slate-100">
                              <div className="flex items-center gap-1 font-bold text-slate-700 mb-1">
                                <MapPin className="w-3.5 h-3.5 text-slate-400" />
                                Delivery Address
                              </div>
                              {o.shipping_address.name && (
                                <div className="font-bold text-slate-800">{o.shipping_address.name}</div>
                              )}
                              <div className="text-slate-600 mt-0.5">
                                {[o.shipping_address.line1, o.shipping_address.line2].filter(Boolean).join(", ")}
                                <br />
                                {[o.shipping_address.city, o.shipping_address.state, o.shipping_address.pincode]
                                  .filter(Boolean)
                                  .join(" - ")}
                              </div>
                              {o.shipping_address.phone && (
                                <div className="text-slate-500 mt-1">Phone: {o.shipping_address.phone}</div>
                              )}
                            </div>
                          )}

                          <div className="bg-white rounded-xl p-3 border border-slate-100 space-y-1">
                            <div className="font-bold text-slate-700 mb-1">Order Summary</div>
                            <div className="text-[11px] text-slate-400 font-mono">ID: {o.order_number}</div>
                            {o.subtotal != null && (
                              <div className="flex justify-between text-slate-600">
                                <span>Subtotal</span>
                                <span>₹{o.subtotal.toLocaleString("en-IN")}</span>
                              </div>
                            )}
                            {o.shipping_charges != null && (
                              <div className="flex justify-between text-slate-600">
                                <span>Shipping</span>
                                <span>{o.shipping_charges === 0 ? "FREE" : `₹${o.shipping_charges}`}</span>
                              </div>
                            )}
                            {o.cod_charges ? (
                              <div className="flex justify-between text-slate-600">
                                <span>COD Charge</span>
                                <span>₹{o.cod_charges}</span>
                              </div>
                            ) : null}
                            <div className="flex justify-between font-black text-slate-900 border-t border-slate-100 pt-1">
                              <span>Total</span>
                              <span>₹{o.total.toLocaleString("en-IN")}</span>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Footer Actions */}
                      <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-black text-slate-900">
                          Total: ₹{Number(o.total).toLocaleString("en-IN")}
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => toggleDetails(o)}
                            className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50"
                          >
                            {isExpanded ? "Hide Details" : "Details"}
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`} />
                          </button>

                          <Link
                            to="/track"
                            search={{ orderId: o.order_number } as any}
                            className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg bg-[#1c4f82] text-white hover:bg-[#163d65] transition"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            Track Order
                          </Link>

                          {canCancel && (
                            <button
                              type="button"
                              onClick={() => cancelOrder(o)}
                              disabled={cancellingId === o._id}
                              className="inline-flex items-center gap-1 text-xs font-bold px-3.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 transition disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              {cancellingId === o._id ? "Cancelling..." : "Cancel Order"}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* Refunds Tab */}
        {activeTab === "refunds" && (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-xs overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 className="font-bold text-slate-900">Refund Reports</h2>
              <button
                onClick={loadRefundReport}
                disabled={refundLoading}
                className="flex items-center gap-1.5 text-xs font-bold text-slate-600 px-3 py-1.5 bg-slate-50 rounded-lg border border-slate-200 hover:bg-slate-100"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refundLoading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>
            {refundLoading ? (
              <div className="p-12 text-center text-sm text-slate-400">Loading refund reports...</div>
            ) : refundReports.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-400">No refund reports found.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {refundReports.map((r, idx) => (
                  <div key={idx} className="px-6 py-4 flex items-center justify-between gap-4">
                    <div>
                      {r.order_id && (
                        <div className="text-xs font-bold text-slate-800">Order: {r.order_id}</div>
                      )}
                      {r.initiated_at && (
                        <div className="text-[11px] text-slate-400">
                          Initiated: {new Date(r.initiated_at).toLocaleDateString("en-IN")}
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      {r.refund_amount != null && (
                        <div className="font-black text-slate-900">
                          ₹{Number(r.refund_amount).toLocaleString("en-IN")}
                        </div>
                      )}
                      {r.refund_status && (
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                          {r.refund_status}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
