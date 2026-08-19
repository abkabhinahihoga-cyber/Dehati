import DeliveryAssignment from "@/app/models/deliveryAssignment.model";
import User from "@/app/models/user.model";

import { auth } from "@/auth";
import connectDb from "@/lib/db";
import { NextResponse } from "next/server";

export async function GET() {
    try{
        const session=await auth()
        if (session?.user?.role !== "deliveryBoy" || !session.user.id) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        await connectDb()
        const driver = await User.exists({
            _id: session.user.id,
            role: "deliveryBoy",
            deliveryStatus: "approved",
            isBlocked: { $ne: true },
        });
        if (!driver) {
            return NextResponse.json({ message: "Approved delivery account required" }, { status: 403 });
        }

        const activeAssignment=await DeliveryAssignment.findOne({
            assignedTo:session.user.id,
            status:"assigned"
        }).populate({
            path:"order",
            select:"-deliveryOtp -pickupOtp -sellerHandoverCode -rejectionOtp"
        }).lean()
        if(!activeAssignment){
            return NextResponse.json(
                {active:false},
                {status:200}
            )
        }
         return NextResponse.json(
                {active:true,assignment:activeAssignment},
                {status:200}
            )
    } catch (error) {
         console.error("Current delivery error:", error);
         return NextResponse.json(
                {message:"Could not load current delivery"},
                {status:500}
            )
    }
    
}
