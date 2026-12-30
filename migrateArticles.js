require("dotenv").config();
const mongoose = require("mongoose");
const Article = require("./models/Admin/Article.js");

async function migrateArticles() {
  try {
    await mongoose.connect(process.env.MONGO_URI); // match your .env variable name
    console.log("Connected to MongoDB for migration...");

    // 1. Drop obsolete legacy index 'slug_1' if it exists
    const indexes = await Article.collection.indexes();
    const hasLegacySlugIndex = indexes.some((idx) => idx.name === "slug_1");

    if (hasLegacySlugIndex) {
      await Article.collection.dropIndex("slug_1");
      console.log("Dropped obsolete index: slug_1");
    } else {
      console.log("Obsolete index slug_1 not found (already clean).");
    }

    // 2. Remove legacy pre-migration test documents lacking 'articleTitle'
    const deletedLegacy = await Article.deleteMany({
      articleTitle: { $exists: false },
    });
    console.log(`Removed ${deletedLegacy.deletedCount} legacy test documents.`);

    // 3. Backfill missing 'articleSlug' on any valid current documents
    const articlesWithoutSlug = await Article.find({
      articleTitle: { $exists: true },
      $or: [{ articleSlug: { $exists: false } }, { articleSlug: null }, { articleSlug: "" }],
    });

    for (const doc of articlesWithoutSlug) {
      await doc.save(); // triggers pre("validate") hook to populate articleSlug
      console.log(`Backfilled articleSlug for: ${doc._id} -> ${doc.articleSlug}`);
    }

    // 4. Sync indexes so MongoDB matches the current Article schema
    await Article.syncIndexes();
    console.log("Article indexes synced with current schema.");
  } catch (error) {
    console.error("Migration failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("Disconnected from MongoDB.");
  }
}

migrateArticles();