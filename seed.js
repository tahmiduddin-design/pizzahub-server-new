import dotenv from "dotenv";
dotenv.config();

import { MongoClient, ObjectId } from "mongodb";
import { MENU_CATEGORIES } from "./lib/constants.js";
import { MENU_ITEM_COLLECTION } from "./lib/menuItems.js";
import { USER_COLLECTION } from "./lib/users.js";

// Demo data for local development:
//   npm run seed
// Creates one premium vendor + one free vendor and 8 approved/active
// items across all categories. Re-running replaces the demo vendors'
// items (matched by their demo emails). Real users are untouched.

const PREMIUM_VENDOR_EMAIL = "demo-premium-vendor@pizzahub.local";
const FREE_VENDOR_EMAIL = "demo-vendor@pizzahub.local";

const IMAGE = (id) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=80`;

const ITEMS = [
  {
    vendor: "premium",
    name: "Margherita Classica",
    description: "San Marzano tomato sauce, fresh mozzarella, basil, cold-pressed olive oil on our signature sourdough crust.",
    price: 12.99,
    category: "Classic Pizzas",
    location: "Downtown",
    image: IMAGE("photo-1513104890138-7c749659a591"),
  },
  {
    vendor: "premium",
    name: "Pepperoni Feast",
    description: "Double pepperoni, mozzarella and oregano over a rich tomato base. Crispy edges, gooey centre.",
    price: 15.99,
    category: "Classic Pizzas",
    location: "Downtown",
    image: IMAGE("photo-1628840042765-356cda07504e"),
  },
  {
    vendor: "premium",
    name: "Garden Veggie Supreme",
    description: "Bell peppers, red onion, sweet corn, mushrooms and olives with a pesto drizzle.",
    price: 13.99,
    category: "Vegetarian Pizzas",
    location: "Uptown",
    image: IMAGE("photo-1571407970349-bc81e7e96d47"),
  },
  {
    vendor: "premium",
    name: "Smoky BBQ Meat Lovers",
    description: "BBQ chicken, smoked beef, turkey ham and mozzarella finished with a smoky BBQ glaze.",
    price: 18.99,
    category: "Meat Lovers",
    location: "Downtown",
    image: IMAGE("photo-1604382354936-07c5d9983bd3"),
  },
  {
    vendor: "free",
    name: "Truffle Funghi Gourmet",
    description: "Wild mushrooms, truffle oil, parmesan and fontina on a thin artisan base.",
    price: 19.99,
    category: "Specialty/Gourmet Pizzas",
    location: "Riverside",
    image: IMAGE("photo-1574071318508-1cdbab80d002"),
  },
  {
    vendor: "free",
    name: "Garlic Bread & Dip",
    description: "Fresh-baked garlic bread slices with herbed butter and a warm marinara dip.",
    price: 6.99,
    category: "Sides & Appetizers",
    location: "Uptown",
    image: IMAGE("photo-1573140247632-f8fd74997d5c"),
  },
  {
    vendor: "free",
    name: "Tiramisu Cup",
    description: "Classic Italian tiramisu with espresso-soaked ladyfingers, mascarpone and cocoa dust.",
    price: 7.49,
    category: "Beverages & Desserts",
    location: "Riverside",
    image: IMAGE("photo-1712262582533-1f1a0d98a1d2"),
  },
  {
    vendor: "premium",
    name: "Sparkling Berry Cooler",
    description: "Chilled mixed-berry sparkling cooler with fresh mint. The perfect pizza partner.",
    price: 4.99,
    category: "Beverages & Desserts",
    location: "Downtown",
    image: IMAGE("photo-1556679343-c7306c1976bc"),
  },
];

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "Missing MONGODB_URI. Copy .env.example to .env and fill it in.",
    );
  }
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db(process.env.MONGODB_DB_NAME || undefined);
    const now = new Date();

    const vendors = {
      premium: {
        _id: new ObjectId(),
        name: "Demo Premium Pizzeria",
        email: PREMIUM_VENDOR_EMAIL,
        emailVerified: true,
        image: null,
        role: "vendor",
        isBlocked: false,
        subscriptionPlan: "premium",
        subscriptionExpiresAt: new Date(now.getTime() + 30 * 86400000),
        createdAt: now,
        updatedAt: now,
      },
      free: {
        _id: new ObjectId(),
        name: "Demo Corner Pizza",
        email: FREE_VENDOR_EMAIL,
        emailVerified: true,
        image: null,
        role: "vendor",
        isBlocked: false,
        subscriptionPlan: "free",
        subscriptionExpiresAt: null,
        createdAt: now,
        updatedAt: now,
      },
    };

    for (const vendor of Object.values(vendors)) {
      const { _id, ...vendorFields } = vendor;
      await db.collection(USER_COLLECTION).updateOne(
        { email: vendor.email },
        { $set: vendorFields, $setOnInsert: { _id } },
        { upsert: true },
      );
      const saved = await db
        .collection(USER_COLLECTION)
        .findOne({ email: vendor.email });
      vendor._id = saved._id;
    }

    const vendorEmails = [PREMIUM_VENDOR_EMAIL, FREE_VENDOR_EMAIL];
    await db
      .collection(MENU_ITEM_COLLECTION)
      .deleteMany({ vendorEmail: { $in: vendorEmails } });

    const docs = ITEMS.map((item, index) => {
      if (!MENU_CATEGORIES.includes(item.category)) {
        throw new Error(`Bad seed category: ${item.category}`);
      }
      const vendor = vendors[item.vendor];
      return {
        vendorId: String(vendor._id),
        vendorName: vendor.name,
        vendorEmail: vendor.email,
        vendorImage: null,
        name: item.name,
        description: item.description,
        price: item.price,
        category: item.category,
        location: item.location,
        image: item.image,
        status: "approved",
        isActive: true,
        featured: vendor.subscriptionPlan === "premium",
        createdAt: new Date(now.getTime() - index * 60000),
        updatedAt: now,
      };
    });

    await db.collection(MENU_ITEM_COLLECTION).insertMany(docs);
    console.log(
      `Seeded ${docs.length} menu items from ${Object.keys(vendors).length} demo vendors.`,
    );
    console.log(`Premium vendor: ${PREMIUM_VENDOR_EMAIL}`);
    console.log(`Free vendor:    ${FREE_VENDOR_EMAIL}`);
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
