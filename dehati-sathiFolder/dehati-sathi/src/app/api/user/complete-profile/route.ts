import { auth } from "@/auth";
import connectDb from "@/lib/db";
import User from "@/app/models/user.model";
import Hub from "@/app/models/hub.model";
import { consumeOtpSessionToken } from "@/lib/otp";
import {
    normalizeOnboardingProfileInput,
    OnboardingValidationError,
} from "@/modules/identity/onboarding";
import { NextRequest, NextResponse } from "next/server";

function isDuplicateMobileError(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === 11000 &&
        "keyPattern" in error &&
        typeof error.keyPattern === "object" &&
        error.keyPattern !== null &&
        "mobile" in error.keyPattern
    );
}

function duplicateMobileResponse() {
    return NextResponse.json(
        {
            code: "MOBILE_ALREADY_REGISTERED",
            message: "This mobile number already has an account. Sign out and log in with that number.",
        },
        { status: 409 },
    );
}

function populatedHubName(value: unknown): string | null {
    if (
        typeof value === "object" &&
        value !== null &&
        "name" in value &&
        typeof value.name === "string"
    ) {
        return value.name;
    }
    return null;
}

export async function POST(req: NextRequest) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        const { language, mobile, otpSessionToken, location, address } =
            normalizeOnboardingProfileInput(await req.json());

        await connectDb();

        const currentUser = await User.findById(session.user.id)
            .select("mobile isNewUser")
            .lean();
        if (!currentUser) {
            return NextResponse.json({ message: "Account not found." }, { status: 404 });
        }

        if (currentUser.isNewUser && (!location || !address)) {
            return NextResponse.json(
                {
                    code: "ONBOARDING_LOCATION_REQUIRED",
                    message: "Choose and confirm your location before continuing.",
                },
                { status: 400 },
            );
        }

        if (!currentUser.mobile && !mobile) {
            return NextResponse.json(
                {
                    code: "MOBILE_REQUIRED",
                    message: "A verified mobile number is required.",
                },
                { status: 400 },
            );
        }

        if (currentUser.mobile && mobile && currentUser.mobile !== mobile) {
            return NextResponse.json(
                {
                    code: "MOBILE_CHANGE_NOT_SUPPORTED",
                    message: "Use the dedicated account recovery flow to change your mobile number.",
                },
                { status: 409 },
            );
        }

        if (mobile && currentUser.mobile !== mobile) {
            const duplicate = await User.exists({
                mobile,
                _id: { $ne: session.user.id },
            });
            if (duplicate) return duplicateMobileResponse();

            if (!otpSessionToken) {
                return NextResponse.json(
                    {
                        code: "MOBILE_VERIFICATION_REQUIRED",
                        message: "Verify this mobile number before continuing.",
                    },
                    { status: 403 },
                );
            }

            const verifiedMobile = await consumeOtpSessionToken(otpSessionToken);
            if (verifiedMobile !== mobile) {
                return NextResponse.json(
                    {
                        code: "INVALID_MOBILE_VERIFICATION",
                        message: "Mobile verification expired or does not match this number.",
                    },
                    { status: 403 },
                );
            }
        }

        const updateData: Record<string, unknown> = { isNewUser: false };
        if (language) updateData.language = language;
        if (mobile) updateData.mobile = mobile;

        // --- CORE LOGIC: LOCATION & HUB LINKING ---
        if (location) {
            
            // 1. Set GeoJSON Location
            updateData.location = {
                type: 'Point',
                coordinates: [location.lng, location.lat], 
                address: address || "Pinned Location"
            };

            // 2. Find Nearest Hub (3.5km Radius)
            const nearestHub = await Hub.findOne({
                location: {
                    $near: {
                        $geometry: { type: "Point", coordinates: [location.lng, location.lat] },
                        $maxDistance: 3500 
                    }
                },
                isActive: true
            });

            // 3. Link or Unlink Hub
            if (nearestHub) {
                updateData.connectedHub = nearestHub._id;
            } else {
                updateData.connectedHub = null; 
            }
        }

        // --- UPDATE USER ---
        const updatedUser = await User.findByIdAndUpdate(
            session.user.id,
            updateData,
            { returnDocument: "after", runValidators: true }
        ).populate('connectedHub', 'name'); 

        if (!updatedUser) {
            return NextResponse.json({ message: "Account not found." }, { status: 404 });
        }

        const hubName = populatedHubName(updatedUser.connectedHub);

        return NextResponse.json({ 
            success: true, 
            user: {
                id: updatedUser._id.toString(),
                name: updatedUser.name,
                mobile: updatedUser.mobile,
                language: updatedUser.language,
            },
            hubName: hubName
        });

    } catch (error: unknown) {
        if (error instanceof OnboardingValidationError) {
            return NextResponse.json({ message: error.message }, { status: 400 });
        }
        if (isDuplicateMobileError(error)) return duplicateMobileResponse();
        console.error("Profile Update Error:", error);
        return NextResponse.json({ message: "Could not update profile." }, { status: 500 });
    }
}
