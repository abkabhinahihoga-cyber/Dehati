import Order from "@/app/models/order.model";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

export type DeliveryVerificationResult = "completed" | "invalid" | "locked" | "unavailable";

export async function completeDeliveryWithCode({
  orderId,
  driverId,
  otp,
  completedStatus,
}: {
  orderId: string;
  driverId: string;
  otp: string;
  completedStatus: "delivered" | "completed";
}): Promise<DeliveryVerificationResult> {
  const now = new Date();
  const available = {
    _id: orderId,
    assignedDeliveryBoy: driverId,
    status: "out_for_delivery",
    $and: [
      {
        $or: [
          { deliveryOtpFailedAttempts: { $exists: false } },
          { deliveryOtpFailedAttempts: { $lt: MAX_FAILED_ATTEMPTS } },
        ],
      },
      {
        $or: [
          { deliveryOtpLockedUntil: { $exists: false } },
          { deliveryOtpLockedUntil: null },
          { deliveryOtpLockedUntil: { $lte: now } },
        ],
      },
    ],
  };

  const statuses = completedStatus === "completed"
    ? ["delivered", "completed"]
    : ["delivered"];
  const completed = await Order.findOneAndUpdate(
    { ...available, deliveryOtp: otp },
    {
      $set: {
        status: completedStatus,
        isPaid: true,
        deliveryOtpFailedAttempts: 0,
      },
      $unset: { deliveryOtpLockedUntil: 1 },
      $push: {
        trackingLogs: {
          $each: statuses.map((status) => ({ status, timestamp: now, user: driverId })),
        },
      },
    },
    { new: true },
  );
  if (completed) return "completed";

  const failed = await Order.findOneAndUpdate(
    { ...available, deliveryOtp: { $ne: otp } },
    { $inc: { deliveryOtpFailedAttempts: 1 } },
    { new: true },
  );
  if (failed) {
    if (failed.deliveryOtpFailedAttempts >= MAX_FAILED_ATTEMPTS) {
      await Order.updateOne(
        { _id: failed._id, deliveryOtpFailedAttempts: { $gte: MAX_FAILED_ATTEMPTS } },
        {
          $set: {
            deliveryOtpFailedAttempts: 0,
            deliveryOtpLockedUntil: new Date(now.getTime() + LOCK_DURATION_MS),
          },
        },
      );
      return "locked";
    }
    return "invalid";
  }

  const order = await Order.findOne({
    _id: orderId,
    assignedDeliveryBoy: driverId,
    status: "out_for_delivery",
  })
    .select("deliveryOtpLockedUntil")
    .lean<{ deliveryOtpLockedUntil?: Date }>();
  if (!order) return "unavailable";
  if (order.deliveryOtpLockedUntil && order.deliveryOtpLockedUntil > now) return "locked";
  return "invalid";
}
