const express = require("express");
const router = express.Router();

const { correctSpeechText } = require("../AI/localAiBridge");

// Define the correction route: POST /api/correct-speech
router.post("/correct-speech", async (req, res) => {
  const { rawText } = req.body;
  if (!rawText || !rawText.trim()) {
    return res.json({ correctedText: "" });
  }

  try {
    const correctedText = await correctSpeechText(rawText);
    return res.json({ correctedText });
  } catch (err) {
    console.error("Speech correction failed, fallback to original text:", err);
    return res.json({ correctedText: rawText });
  }
});

module.exports = router;
