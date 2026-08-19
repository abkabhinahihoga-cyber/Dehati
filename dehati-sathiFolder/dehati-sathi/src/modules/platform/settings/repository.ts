import type { PlatformSettings } from "./types";

export interface PlatformSettingsRepository {
  get(): Promise<PlatformSettings>;
  save(settings: PlatformSettings): Promise<PlatformSettings>;
}
