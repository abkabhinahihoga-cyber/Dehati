import connectDb from "@/lib/db";
import User from "@/app/models/user.model";
import { requestWhatsappOtp } from "@/lib/otp";
import { normalizeIndianMobile } from "@/lib/phone";
import { auth } from "@/auth";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    await connectDb();

    const { mobile, purpose = "login" } = await req.json();

    if (!mobile) {
      return NextResponse.json({ message: "Mobile number is required." }, { status: 400 });
    }

    if (!["login", "register", "forgot", "onboarding"].includes(purpose)) {
      return NextResponse.json({ message: "Invalid OTP purpose." }, { status: 400 });
    }

    // Validate & normalise
    const phone = normalizeIndianMobile(mobile);
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

    // ── Login path: redirect new numbers to register ─────────────────────────
    if (purpose === "login") {
      const user = await User.findOne({ mobile: phone.mobile });
      if (!user) {
        // Don't send OTP – let the UI redirect to /register
        return NextResponse.json({ success: true, isNewUser: true });
      }
    }

    // ── Register path: block already-registered numbers ───────────────────────
    if (purpose === "register") {
      const user = await User.findOne({ mobile: phone.mobile });
      if (user) {
        return NextResponse.json(
          { message: "Mobile number is already registered. Please login instead." },
          { status: 400 }
        );
      }
    }

    if (purpose === "forgot") {
        const user = await User.findOne({ mobile: phone.mobile });
        if (!user) {
          return NextResponse.json({ message: "Mobile number not registered." }, { status: 400 });
        }
        // proceed to send OTP
      }

    if (purpose === "onboarding") {
      const session = await auth();
      if (!session?.user?.id) {
        return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
      }

      const currentUser = await User.findById(session.user.id)
        .select("mobile isNewUser")
        .lean();
      if (!currentUser || !currentUser.isNewUser || currentUser.mobile) {
        return NextResponse.json(
          { message: "Mobile onboarding is not available for this account." },
          { status: 403 },
        );
      }

      const existingUser = await User.exists({
        mobile: phone.mobile,
        _id: { $ne: session.user.id },
      });
      if (existingUser) {
        return NextResponse.json(
          {
            code: "MOBILE_ALREADY_REGISTERED",
            message: "This mobile number already has an account. Sign out and log in with that number.",
          },
          { status: 409 },
        );
      }
    }

    // Send OTP
    const result = await requestWhatsappOtp({ phone, ip });

    return NextResponse.json({
      success: true,
      message: "OTP sent on WhatsApp.",
      ...result,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { message: error instanceof Error ? error.message : "Failed to send OTP." },
      { status: 400 }
    );
  }
}
