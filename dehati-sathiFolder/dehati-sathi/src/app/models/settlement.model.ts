import mongoose, { Schema } from "mongoose";

const settlementLineSchema = new Schema(
  {
    order: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    item: { type: Schema.Types.ObjectId, required: true },
    grossAmount: { type: Number, min: 0, required: true },
  },
  { _id: false },
);

const settlementSchema = new Schema(
  {
    hub: { type: Schema.Types.ObjectId, ref: "Hub", required: true, index: true },
    seller: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    initiatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    grossAmount: { type: Number, min: 0, required: true },
    taxAmount: { type: Number, min: 0, required: true },
    netAmount: { type: Number, min: 0, required: true },
    legacyPaidOffset: { type: Number, min: 0, default: 0 },
    lines: { type: [settlementLineSchema], required: true },
    codeHash: { type: String, required: true, select: false },
    codeExpiresAt: { type: Date, required: true },
    failedAttempts: { type: Number, min: 0, default: 0 },
    lockedUntil: { type: Date },
    status: {
      type: String,
      enum: ["pending", "completed", "expired", "cancelled"],
      default: "pending",
      index: true,
    },
    completedAt: { type: Date },
  },
  { timestamps: true },
);

settlementSchema.index(
  { hub: 1, seller: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } },
);

const Settlement = mongoose.models.Settlement || mongoose.model("Settlement", settlementSchema);
export default Settlement;
