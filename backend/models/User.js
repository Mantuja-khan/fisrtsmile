import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import crypto from "crypto";

export const generateUniqueUserCode = () =>
  `TRV-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

const userSchema = new mongoose.Schema(
  {
    unique_id: { type: String, unique: true, sparse: true },
    full_name: { type: String },
    email: { type: String, required: true, unique: true },
    phone: { type: String },
    password: { type: String, required: true },
    address: { type: String },
    city: { type: String },
    state: { type: String },
    pincode: { type: String },
    role: { type: String, enum: ["user", "admin"], default: "user" },
    isBlocked: { type: Boolean, default: false },
    cart: [
      {
        id: { type: String },
        qty: { type: Number }
      }
    ],
  },
  { timestamps: true },
);

userSchema.pre("save", async function () {
  if (!this.unique_id) {
    let candidate = generateUniqueUserCode();
    // Retry on rare collision
    while (await mongoose.models.User.exists({ unique_id: candidate })) {
      candidate = generateUniqueUserCode();
    }
    this.unique_id = candidate;
  }
  if (!this.isModified("password")) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

const User = mongoose.model("User", userSchema);
export default User;
