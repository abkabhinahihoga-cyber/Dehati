import type { ClientSession } from "mongoose";

import Settings from "@/app/models/settings.model";
import connectDb from "@/lib/db";

import type { PlatformSettingsRepository } from "./repository";
import {
  DEFAULT_PLATFORM_SETTINGS,
  normalizePlatformSettings,
  type PlatformSettings,
} from "./types";

export class MongoPlatformSettingsRepository implements PlatformSettingsRepository {
  constructor(private readonly session?: ClientSession) {}

  async get(): Promise<PlatformSettings> {
    await connectDb();
    const query = Settings.findOne()
      .select(
        "platformFeeTiers platformFeeWholesale platformFeeRetail gstPercentage baseDeliveryFee deliveryFeePerKm hubCoverageRadiusKm autoApproveSellers",
      )
      .lean();
    if (this.session) query.session(this.session);
    const settings = await query;

    return settings ? normalizePlatformSettings(settings) : DEFAULT_PLATFORM_SETTINGS;
  }

  async save(settings: PlatformSettings): Promise<PlatformSettings> {
    await connectDb();
    const normalized = normalizePlatformSettings(settings);
    const saved = await Settings.findOneAndUpdate({}, normalized, {
      new: true,
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: true,
      session: this.session,
    }).lean();

    if (!saved) throw new Error("MongoDB did not return saved platform settings.");
    return normalizePlatformSettings(saved);
  }
}
