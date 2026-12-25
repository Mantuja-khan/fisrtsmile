import mongoose from "mongoose";
import Product from "../models/Product.js";
import Order from "../models/Order.js";

const convertToNumericId = (idStr, suffix = "") => {
  if (!idStr) return 0;
  const cleanStr = idStr.toString();
  if (/^\d+$/.test(cleanStr)) {
    return Number(cleanStr);
  }
  let hash = 0;
  const strToHash = cleanStr + suffix;
  for (let i = 0; i < strToHash.length; i++) {
    const char = strToHash.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash);
};

async function findProductForOrderItem(item) {
  if (item.product && mongoose.Types.ObjectId.isValid(item.product)) {
    const byId = await Product.findById(item.product);
    if (byId) return byId;
  }

  const candidateIds = [
    item.variant_id,
    item.product_id,
    item.sku,
    item.product,
  ]
    .filter(Boolean)
    .map(String);

  if (candidateIds.length > 0) {
    const allProducts = await Product.find({});
    for (const prod of allProducts) {
      const variantNum = String(
        convertToNumericId(prod.shiprocketVariantId || prod._id, "-variant")
      );
      const prodNum = String(convertToNumericId(prod._id));
      if (
        candidateIds.includes(String(prod._id)) ||
        candidateIds.includes(variantNum) ||
        candidateIds.includes(prodNum) ||
        (prod.sku && candidateIds.includes(String(prod.sku))) ||
        (prod.shiprocketVariantId && candidateIds.includes(String(prod.shiprocketVariantId)))
      ) {
        return prod;
      }
    }
  }

  if (item.name) {
    const byName = await Product.findOne({ name: item.name });
    if (byName) return byName;
  }

  return null;
}

/**
 * Atomically deducts product stock once for a non-cancelled order.
 */
export async function deductStockForOrder(orderId) {
  if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) return false;

  const claimed = await Order.findOneAndUpdate(
    {
      _id: orderId,
      stock_deducted: { $ne: true },
      status: { $nin: ["Cancelled", "Returned"] },
    },
    { $set: { stock_deducted: true, stock_restored: false } },
    { new: true }
  );

  if (!claimed) return false;

  for (const item of claimed.items || []) {
    const qty = Math.max(1, Number(item.quantity || item.qty || 1));
    const prod = await findProductForOrderItem(item);
    if (!prod) continue;

    const currentStock =
      typeof prod.stock === "number" ? prod.stock : prod.in_stock ? 100 : 0;
    const nextStock = Math.max(0, currentStock - qty);
    prod.stock = nextStock;
    prod.in_stock = nextStock > 0;
    await prod.save();
  }

  return true;
}

/**
 * Atomically restores product stock once when an order is cancelled/returned.
 */
export async function restoreStockForOrder(orderId) {
  if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) return false;

  const claimed = await Order.findOneAndUpdate(
    {
      _id: orderId,
      stock_deducted: true,
      stock_restored: { $ne: true },
    },
    { $set: { stock_restored: true } },
    { new: true }
  );

  if (!claimed) return false;

  for (const item of claimed.items || []) {
    const qty = Math.max(1, Number(item.quantity || item.qty || 1));
    const prod = await findProductForOrderItem(item);
    if (!prod) continue;

    const currentStock =
      typeof prod.stock === "number" ? prod.stock : prod.in_stock ? 100 : 0;
    const nextStock = Math.max(0, currentStock + qty);
    prod.stock = nextStock;
    prod.in_stock = nextStock > 0;
    await prod.save();
  }

  return true;
}
