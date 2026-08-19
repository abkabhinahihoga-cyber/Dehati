import Settings from "@/app/models/settings.model";

export type OrderFeeSettings = {
  platformFeeTiers: Array<{
    minAmount: number;
    maxAmount: number;
    fee: number;
  }>;
  gstPercentage: number;
  baseDeliveryFee: number;
  deliveryFeePerKm: number;
  hubCoverageRadiusKm: number;
};

export const DEFAULT_ORDER_FEE_SETTINGS: OrderFeeSettings = {
  platformFeeTiers: [
    { minAmount: 0, maxAmount: 50, fee: 8 },
    { minAmount: 50, maxAmount: 100, fee: 6 },
    { minAmount: 100, maxAmount: 300, fee: 5 },
    { minAmount: 300, maxAmount: 500, fee: 8 },
    { minAmount: 500, maxAmount: 999999, fee: 10 },
  ],
  gstPercentage: 5,
  baseDeliveryFee: 5,
  deliveryFeePerKm: 2,
  hubCoverageRadiusKm: 3.5,
};

export async function getOrderFeeSettings(): Promise<OrderFeeSettings> {
  const settings = await Settings.findOne()
    .select("platformFeeTiers gstPercentage baseDeliveryFee deliveryFeePerKm hubCoverageRadiusKm")
    .lean<OrderFeeSettings>();

  return settings ?? DEFAULT_ORDER_FEE_SETTINGS;
}
