import mongoose, { Schema, Document } from "mongoose";

export interface IOrder extends Document {
  user: mongoose.Types.ObjectId;
  items: {
    product: mongoose.Types.ObjectId;
    name: string;
    price: number;
    unit: string;
    images: string[];
    seller: mongoose.Types.ObjectId;
    quantity: number;
    settlementId?: mongoose.Types.ObjectId;
    settledAt?: Date;
  }[];
  isPaid: boolean;
  totalAmount: number;
  paymentMethod: "cod" | "upi";
  idempotencyKey?: string;
  
  // Flexible address to handle both Shipping Address and Pickup Location objects
  address: {
    fullName: string;
    mobile: string;
    village?: string;
    district?: string;
    state?: string;
    pincode?: string;
    fullAddress: string;
    latitude: number;
    longitude: number;
    isPickup?: boolean;
    pickupType?: 'hub-pickup' | 'farm-pickup';
  };
  
  // New Tracking Fields
  rejectedBy: mongoose.Types.ObjectId[];
  deliveryType: 'home-delivery' | 'hub-pickup' | 'farm-pickup';

  assignment?: mongoose.Types.ObjectId;
  assignedDeliveryBoy?: mongoose.Types.ObjectId;
  connectedHub?: mongoose.Types.ObjectId; 
  isOpenForDelivery: boolean;
  deliveryBoyStatus: 'pending' | 'accepted' | 'rejected';
  
  // New Financial Fields
  platformFee: number;
  gstAmount: number;
  deliveryFee: number;
  walletDiscount: number;

  // New Verification & Quality Fields
  pickupOtp?: string;          // Buyer shows this to SELLER (farm-pickup only)
  deliveryOtp?: string;        // Buyer shows this to HUB (hub-pickup collection)
  deliveryOtpFailedAttempts: number;
  deliveryOtpLockedUntil?: Date;
  sellerHandoverCode?: string; // HUB/DELIVERY BOY shows this to SELLER to collect order
  rejectionOtp?: string;       // HUB generates this when rejecting a seller's product. Seller enters it to verify penalty.
  qualityStatus: 'pending' | 'approved' | 'rejected' | 'rejected_pending_verification';
  qualityRejectionReason?: string;
  qualityImages?: string[];
  disputeStatus: 'none' | 'raised' | 'resolved';
  penaltyAmount?: number;
  rejectedReason?: string;

  // Logging
  trackingLogs: {
    status: string;
    timestamp: Date;
    location?: { lat: number; lng: number };
    user?: mongoose.Types.ObjectId;
  }[];

  status: "pending" | "accepted" | "processing" | "ready" | "picked_up" | "quality_check" | "ready_at_hub" | "out_for_delivery" | "delivered" | "completed" | "rejected" | "under_review" | "driver_unavailable" | "cancelled";
  
  createdAt?: Date;
  updatedAt?: Date;
}

const orderSchema = new mongoose.Schema<IOrder>(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    items: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Grocery",
          required: true,
        },
        name: { type: String, required: true },
        price: { type: Number, min: 0, required: true },
        unit: String,
        images: [String],
        quantity: { type: Number, min: 0.001, max: 10000, required: true },
        seller: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        settlementId: { type: mongoose.Schema.Types.ObjectId, ref: "Settlement", default: null },
        settledAt: { type: Date },
      },
    ],
    paymentMethod: {
      type: String,
      enum: ["cod", "upi"], 
      default: "cod",
    },
    idempotencyKey: { type: String, minlength: 16, maxlength: 128 },
    isPaid: {
      type: Boolean,
      default: false,
    },
    totalAmount: { type: Number, min: 0, required: true },
    
    // New Financial Fields
    platformFee: { type: Number, min: 0, default: 0 },
    gstAmount: { type: Number, min: 0, default: 0 },
    deliveryFee: { type: Number, min: 0, default: 0 },
    walletDiscount: { type: Number, min: 0, default: 0 },

    // Verification & Quality Fields
    pickupOtp: { type: String },
    deliveryOtp: { type: String },
    deliveryOtpFailedAttempts: { type: Number, min: 0, default: 0 },
    deliveryOtpLockedUntil: { type: Date },
    sellerHandoverCode: { type: String },
    rejectionOtp: { type: String },
    qualityStatus: { type: String, enum: ['pending', 'approved', 'rejected', 'rejected_pending_verification'], default: 'pending' },
    qualityRejectionReason: { type: String },
    qualityImages: [{ type: String }],
    disputeStatus: { type: String, enum: ['none', 'raised', 'resolved'], default: 'none' },
    penaltyAmount: { type: Number, default: 0 },
    rejectedReason: { type: String },

    // Tracking Logs
    trackingLogs: [{
      status: { type: String },
      timestamp: { type: Date, default: Date.now },
      location: { lat: Number, lng: Number },
      user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
    }],
    
    // Use Mixed type to store whatever address object comes from frontend
    address: { type: Schema.Types.Mixed, required: true }, 
    
    rejectedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    // 👇 SAVED: This field was missing before
    deliveryType: { 
        type: String, 
        enum: ['home-delivery', 'hub-pickup', 'farm-pickup'], 
        default: 'home-delivery' 
    },

    assignment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DeliveryAssignment",
      default: null,
    },
    assignedDeliveryBoy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    connectedHub: { type: mongoose.Schema.Types.ObjectId, ref: "Hub" }, 

    isOpenForDelivery: { type: Boolean, default: false }, 

    deliveryBoyStatus: {
      type: String,
      enum: ['pending', 'accepted', 'rejected'],
      default: 'pending' 
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "processing", "ready", "picked_up", "quality_check", "ready_at_hub", "out_for_delivery", "delivered", "completed", "rejected", "under_review", "driver_unavailable", "cancelled"],
      default: "pending",
    },
  },
  { timestamps: true }
);

orderSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true, sparse: true });

const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);
export default Order;
