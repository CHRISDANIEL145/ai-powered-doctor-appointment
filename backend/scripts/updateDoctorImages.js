import mongoose from "mongoose";
import doctorModel from "../models/doctorModel.js";

const MONGODB_URI = process.env.MONGODB_URI || "your_mongodb_connection_string_here";

const updateDoctorImages = async () => {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    const updates = [
      {
        _id: "doc1", // Replace with actual doctor _id from your database
        image: "https://res.cloudinary.com/dh0xmhba9/image/upload/v1757739781/doc1a_rts5ny.png",
      },
      {
        _id: "doc2", // Replace with actual doctor _id from your database
        image: "https://res.cloudinary.com/dh0xmhba9/image/upload/v1757739781/doc2a_placeholder.png",
      },
      {
        _id: "doc3", // Replace with actual doctor _id from your database
        image: "https://res.cloudinary.com/dh0xmhba9/image/upload/v1757739781/doc3a_placeholder.png",
      },
    ];

    for (const update of updates) {
      const result = await doctorModel.findOneAndUpdate(
        { _id: update._id },
        { image: update.image },
        { new: true }
      );
      if (result) {
        console.log(`Updated image for doctor ${update._id}`);
      } else {
        console.log(`Doctor with _id ${update._id} not found`);
      }
    }

    await mongoose.disconnect();
    console.log("Doctor images update completed.");
  } catch (error) {
    console.error("Error updating doctor images:", error);
    process.exit(1);
  }
};

updateDoctorImages();
