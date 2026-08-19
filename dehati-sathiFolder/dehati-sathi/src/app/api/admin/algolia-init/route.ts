import { NextResponse } from "next/server";
import { algoliaClient } from "@/lib/algolia";
import { auth } from "@/auth";

export async function GET() {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }
        if (session.user.role !== "admin") {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        console.log("⚙️ Configuring Algolia Index (v5)...");

        // 🔍 Check if we are using the Mock Client (Offline) or Real Client (v5)
        // The Real v5 client has 'setSettings'. The Mock might rely on initIndex.
        // We handle both cases to be safe.

        if (typeof algoliaClient.setSettings === 'function') {
            // ✅ ALGOLIA v5 SYNTAX (Real Client)
            await algoliaClient.setSettings({
                indexName: "products",
                indexSettings: {
                    searchableAttributes: [
                        'name',
                        'category',
                        'description',
                        'seller.name',
                        'tags'
                    ],
                    attributesForFaceting: [
                        'category',
                        'seller.id',
                        'filterOnly(price)',
                        'productType'
                    ],
                    customRanking: [
                        'desc(rating)',
                        'asc(price)'
                    ],
                    typoTolerance: 'min',
                }
            });
        } else if (typeof (algoliaClient as unknown as { initIndex?: unknown }).initIndex === 'function') {
            // ⚠️ LEGACY / MOCK SYNTAX (Fallback)
            const legacyClient = algoliaClient as unknown as {
                initIndex: (name: string) => {
                    setSettings: (settings: Record<string, unknown>) => Promise<unknown>;
                };
            };
            const index = legacyClient.initIndex("products");
            await index.setSettings({
                searchableAttributes: ['name', 'category', 'description'],
                attributesForFaceting: ['category', 'seller.id', 'price'],
            });
        } else {
            throw new Error("Algolia Client is invalid or incompatible.");
        }

        return NextResponse.json({ success: true, message: "✅ Algolia Index Configured Successfully!" });

    } catch (error: unknown) {
        console.error("Config Error:", error);
        return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
    }
}
