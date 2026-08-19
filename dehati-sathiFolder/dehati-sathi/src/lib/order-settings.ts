import type { ClientSession } from "mongoose";

import { getPlatformSettings } from "@/modules/platform/settings/service";
import {
  DEFAULT_PLATFORM_SETTINGS,
  toOrderFeeSettings,
  type OrderFeeSettings,
} from "@/modules/platform/settings/types";

export type { OrderFeeSettings } from "@/modules/platform/settings/types";

export const DEFAULT_ORDER_FEE_SETTINGS: OrderFeeSettings =
  toOrderFeeSettings(DEFAULT_PLATFORM_SETTINGS);

export async function getOrderFeeSettings(session?: ClientSession): Promise<OrderFeeSettings> {
  const settings = await getPlatformSettings({ mongoSession: session });
  return toOrderFeeSettings(settings);
}
