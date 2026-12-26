import { createFileRoute, Link } from "@tanstack/react-router";
import { CheckCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import api from "@/services/api";
import { useShop } from "@/store/shop";
import { useAuth } from "@/store/auth";
import ShiprocketLoginButton from "@/components/ShiprocketLoginButton";

export const Route = createFileRoute("/payment-success")({
  component: PaymentSuccess,
});

function PaymentSuccess() {
  const qc = useQueryClient();
  const { clearCart } = useShop();
  const { hasPhoneLogin } = useAuth();
  const [syncing, setSyncing] = useState(true);

  useEffect(() => {
    let active = true;
    async function confirmAndUpdateStock() {
      try {
        const params = new URLSearchParams(window.location.search);
        const queryOrderId =
          params.get("order_id") ||
          params.get("orderId") ||
          params.get("fastrr_order_id");
        const pendingId = localStorage.getItem("pending_shiprocket_order_id");
        const pendingSource = localStorage.getItem("pending_shiprocket_source");
        const targetId = queryOrderId || pendingId || undefined;

        await api.post("/shiprocket/confirm-order", targetId ? { order_id: targetId } : {});
        if (pendingId) {
          localStorage.removeItem("pending_shiprocket_order_id");
        }
        localStorage.removeItem("pending_shiprocket_source");
        if (pendingId && pendingSource !== "buy_now") {
          clearCart();
        }
      } catch {
        // Non-fatal: webhook or My Orders sync will also reconcile stock
      } finally {
        qc.invalidateQueries({ queryKey: ["products"] });
        qc.invalidateQueries({ queryKey: ["admin-products"] });
        qc.invalidateQueries({ queryKey: ["admin-orders"] });
        if (active) setSyncing(false);
      }
    }
    confirmAndUpdateStock();
    return () => {
      active = false;
    };
  }, [clearCart, qc]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-card border border-border p-8 text-center animate-in fade-in slide-in-from-bottom-4">
        <div className="size-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6 text-emerald-600">
          <CheckCircle className="size-10" />
        </div>
        <h1 className="text-2xl text-slate-900 mb-2 font-bold">Payment Successful!</h1>
        <p className="text-slate-500 mb-6 text-sm">
          {syncing
            ? "Confirming your order and updating inventory..."
            : "Hurray! Your order payment has been verified. We've already connected with Shiprocket to schedule your dispatch."}
        </p>
        <div className="flex flex-col gap-3">
          {hasPhoneLogin ? (
            <Link
              to="/my-orders"
              className="w-full bg-primary text-white font-semibold py-3 rounded-xl hover:opacity-90 transition"
            >
              View My Orders
            </Link>
          ) : (
            <ShiprocketLoginButton
              buttonText="Login with Phone to Track Orders"
              className="w-full py-3 text-xs font-bold uppercase rounded-xl bg-[#802a8f] hover:bg-[#802a8f]/90 text-white"
            />
          )}
          <Link to="/" className="text-sm text-slate-500 font-medium hover:underline">
            Back to Homepage
          </Link>
        </div>
      </div>
    </div>
  );
}
