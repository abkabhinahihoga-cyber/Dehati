import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import {
  getPlatformSettings,
  savePlatformSettings,
} from "@/modules/platform/settings/service";
import { PlatformSettingsValidationError } from "@/modules/platform/settings/types";

async function requireAdmin() {
  const session = await auth();
  return session?.user?.role === "admin";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected settings error.";
}

export async function GET() {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
    }

    const settings = await getPlatformSettings();
    return NextResponse.json({ success: true, settings }, { status: 200 });
  } catch (error: unknown) {
    return NextResponse.json({ success: false, message: errorMessage(error) }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
    }

    const settings = await savePlatformSettings(await req.json());
    return NextResponse.json({ success: true, settings }, { status: 200 });
  } catch (error: unknown) {
    const status = error instanceof PlatformSettingsValidationError ? 400 : 500;
    return NextResponse.json({ success: false, message: errorMessage(error) }, { status });
  }
}
