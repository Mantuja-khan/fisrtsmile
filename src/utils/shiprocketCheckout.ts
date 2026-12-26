import api from "@/services/api";

export interface ShiprocketCheckoutItem {
  variant_id: string | number;
  quantity: number;
}

function loadShopifyCheckoutScript(): Promise<any> {
  return new Promise((resolve, reject) => {
    const existing = (window as any).__ShiprocketShopifyCheckout || (window as any).HeadlessCheckout;
    if (existing && typeof existing.addToCart === "function") {
      resolve(existing);
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout-ui.shiprocket.com/assets/js/channels/shopify.js";
    script.async = true;
    script.onload = () => {
      const loaded = (window as any).__ShiprocketShopifyCheckout || (window as any).HeadlessCheckout;
      if (loaded && typeof loaded.addToCart === "function") {
        resolve(loaded);
      } else {
        reject(new Error("Shiprocket checkout script loaded without addToCart."));
      }
    };
    script.onerror = () => reject(new Error("Failed to load Shiprocket checkout script."));
    document.head.appendChild(script);
  });
}

export async function initiateShiprocketCheckout(
  nativeEvent: Event | undefined,
  items: ShiprocketCheckoutItem[],
  onCallback?: (data: any) => void,
  source: "cart" | "buy_now" = "cart",
): Promise<void> {
  const origin = window.location.origin;
  const payload = {
    cartData: { items },
    redirectUrl: `${origin}/payment-success`,
    timestamp: new Date().toISOString(),
  };

  try {
    localStorage.setItem("pending_shiprocket_source", source);
  } catch {
    // ignore storage errors
  }

  const res = await api.post("/shiprocket/checkout-token", payload);

  const pendingOrderId =
    res.data?.result?.data?.order_id ||
    res.data?.data?.order_id ||
    res.data?.order_id;
  if (pendingOrderId) {
    try {
      localStorage.setItem("pending_shiprocket_order_id", String(pendingOrderId));
    } catch {
      // ignore storage errors
    }
  }

  const redirectUrl =
    res.data?.redirectUrl ||
    res.data?.result?.redirectUrl ||
    res.data?.redirect_url ||
    res.data?.result?.redirect_url;

  if (redirectUrl) {
    window.location.href = redirectUrl;
    return;
  }

  const token = res.data?.token || res.data?.result?.token;
  if (!token) {
    throw new Error("No checkout token returned from server.");
  }

  let headless = (window as any).__ShiprocketShopifyCheckout || (window as any).HeadlessCheckout;
  if (!headless || typeof headless.addToCart !== "function") {
    headless = await loadShopifyCheckoutScript();
  }

  headless.addToCart(
    nativeEvent,
    token,
    { fallbackUrl: `${origin}/cart` },
    (cbData: any) => {
      if (pendingOrderId && !cbData?.exitCheckout) {
        api
          .post("/shiprocket/confirm-order", { order_id: String(pendingOrderId) })
          .catch(() => {});
      }
      if (onCallback) onCallback(cbData);
    },
  );
}
