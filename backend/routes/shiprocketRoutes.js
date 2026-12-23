import express from "express";
import {
  getShiprocketProducts,
  getShiprocketCollections,
  getShiprocketCollectionProducts,
  checkoutToken,
  orderWebhook,
  loginToken,
  customerData,
  getOrderDetails,
  getOrderList,
  confirmShiprocketOrder,
  cancelShiprocketOrder,
  refundInitiate,
  refundReport,
} from "../controllers/shiprocketController.js";
import { protect, optionalProtect } from "../middleware/authMiddleware.js";




const router = express.Router();

router.get("/products", getShiprocketProducts);
router.get("/collections", getShiprocketCollections);
router.get(
  "/collection-products",
  getShiprocketCollectionProducts
);
router.get(
  "/collection-products/:id",
  getShiprocketCollectionProducts
);

router.post("/login-token", loginToken);
router.post("/customer-data", customerData);

router.post("/checkout-token", optionalProtect, checkoutToken);
router.post("/order-webhook", orderWebhook);
router.post("/order-details", protect, getOrderDetails);
router.post("/order-list", protect, getOrderList);
router.post("/confirm-order", optionalProtect, confirmShiprocketOrder);
router.post("/cancel-order", protect, cancelShiprocketOrder);
router.post("/refund-initiate", protect, refundInitiate);
router.post("/refund-report", protect, refundReport);

export default router;