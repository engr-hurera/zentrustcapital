const mongoose = require("mongoose");
require("dotenv").config();

// Use your process.env variable name. (Make sure it matches MONGO_URI from app.js)
const DB_PATH = process.env.MONGO_URI;

const connectMongo = async () => {
  if (!DB_PATH) {
    mongoose.set("bufferCommands", false);
    console.warn("⚠️ MONGO_URI not set — running without MongoDB connection.");
    return false;
  }

  try {
    // Mongoose manages its own internal connection state globally
    await mongoose.connect(DB_PATH, { serverSelectionTimeoutMS: 5000 });
    console.log("✅ Mongoose connected to MongoDB successfully.");
    return true;
  } catch (err) {
    mongoose.set("bufferCommands", false);
    console.error("❌ Mongoose connection failure: ", err.message);
    return false;
  }
};

exports.connectMongo = connectMongo;
