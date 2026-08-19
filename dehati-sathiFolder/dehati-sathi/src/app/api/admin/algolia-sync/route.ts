import { NextResponse } from "next/server";
import dbConnect from "@/lib/db";
// 👇 FIX: Import 'Grocery' instead of 'Product'
import Grocery from "@/app/models/grocery.model"; 
import { productIndex } from "@/lib/algolia";
import { auth } from "@/auth";

type SearchProduct = {
    _id: { toString(): string };
    name?: string;
    category?: string;
    description?: string;
    retailPrice?: number;
    images?: string[];
    seller?: { name?: string; shopName?: string };
    tags?: string[];
    rating?: number;
};

export async function GET() {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }
        if (session.user.role !== "admin") {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        await dbConnect();
        
        // 1. Fetch all groceries from MongoDB
        // 👇 FIX: Use 'Grocery.find'
        const products = await Grocery.find({})
            .select('name category description retailPrice images seller tags rating') 
            .populate('seller', 'name shopName') 
            .lean();

        if (!products.length) {
            return NextResponse.json({ success: false, message: "No groceries found in DB to sync." });
        }

        console.log(`📦 Found ${products.length} items. Syncing to Algolia...`);

        // 2. Transform to Algolia Format
        const records = products.map((product) => {
          const p = product as unknown as SearchProduct;
          return {
            objectID: p._id.toString(), 
            name: p.name,
            description: p.description,
            category: p.category,
            price: p.retailPrice, // Ensure this matches your Schema (retailPrice vs price)
            image: p.images?.[0] || "",
            seller: {
                name: p.seller?.name || "Unknown",
                shopName: p.seller?.shopName
            },
            tags: p.tags || [],
            rating: p.rating || 0
          };
        });

        // 3. Upload to Algolia in Parallel
        await Promise.all(
            records.map((record) => productIndex.saveObject(record))
        );

        return NextResponse.json({ 
            success: true, 
            message: `✅ Successfully synced ${products.length} groceries to Algolia!` 
        });

    } catch (error: unknown) {
        console.error("Sync Error:", error);
        return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
    }
}
