// backend/AI/ManualMode/manualHandler.js
const express = require("express");
const router = express.Router();
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const Groq = require("groq-sdk");

const { chatWithManualAI, clearManualHistory } = require("./aiService");
const chatMemory = require("../memory/chatMemory");

function runAudioProfiler(destPath, wordCount) {
  const pythonDir = path.resolve(__dirname, "../python");
  const python = path.join(
    pythonDir,
    "venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
  return new Promise((resolve, reject) => {
    const child = spawn(
      python,
      [
        path.join(pythonDir, "audio", "audio_profiler.py"),
        destPath,
        String(wordCount),
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      try {
        const profile = JSON.parse(output.trim().split(/\r?\n/).pop());
        if (code !== 0 || !profile.success) {
          throw new Error(profile.error || "Audio profiling failed.");
        }
        resolve(profile);
      } catch (err) {
        reject(err);
      }
    });
  });
}

function createTimer(label) {
  const start = performance.now();
  return {
    end(extra = "") {
      const elapsed = performance.now() - start;
      console.log(
        `⏱️ [${label}] ${elapsed.toFixed(0)} ms${extra ? ` - ${extra}` : ""}`,
      );
      return elapsed;
    },
  };
}

function emitConversationState(socket, extra = {}) {
  const activeId = chatMemory.getActiveConversationId();
  socket.emit("manual_conversations", {
    conversations: chatMemory.getAllConversations(),
    activeConversationId: activeId,
    messages: activeId ? chatMemory.toClientMessages(activeId) : [],
    ...extra,
  });
}

function persistUploadedImage(file, conversationId) {
  const safeName = String(file.originalname || "upload.png").replace(
    /[^\w.\-()+\s]/g,
    "_",
  );
  const destDir = path.join(chatMemory.getManualUploadRoot(), conversationId);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const filename = `${Date.now()}-${safeName}`;
  const destPath = path.join(destDir, filename);

  try {
    fs.renameSync(file.path, destPath);
  } catch {
    fs.copyFileSync(file.path, destPath);
    fs.unlink(file.path, () => {});
  }

  const imageUrl = `/uploads/manual/${conversationId}/${filename}`;
  return { destPath, imageUrl, imageName: file.originalname || safeName };
}

// ==========================================
// 1. Manual Mode Socket.IO listener
// ==========================================
function registerManualSocket(socket, io) {
  socket.on("manual_list_conversations", () => {
    emitConversationState(socket);
  });

  socket.on("manual_new_conversation", () => {
    const conversation = chatMemory.createConversation("New check");
    socket.emit("manual_conversation_created", {
      conversation: {
        id: conversation.id,
        title: conversation.title,
        created_at: conversation.created_at,
        updated_at: conversation.updated_at,
        message_count: 0,
        preview: "",
      },
      conversations: chatMemory.getAllConversations(),
      activeConversationId: conversation.id,
      messages: [],
    });
  });

  socket.on("manual_switch_conversation", (data) => {
    const conversationId = data?.conversationId;
    const conversation = chatMemory.switchConversation(conversationId);
    if (!conversation) {
      socket.emit("manual_conversation_error", {
        error: "Conversation not found.",
      });
      return;
    }

    socket.emit("manual_conversation_switched", {
      activeConversationId: conversation.id,
      messages: chatMemory.toClientMessages(conversation.id),
      conversations: chatMemory.getAllConversations(),
    });
  });

  socket.on("manual_rename_conversation", (data) => {
    const conversationId = data?.conversationId;
    const title = data?.title;
    const conversation = chatMemory.renameConversation(conversationId, title);
    if (!conversation) {
      socket.emit("manual_conversation_error", {
        error: "Could not rename conversation.",
      });
      return;
    }

    socket.emit("manual_conversation_renamed", {
      conversationId: conversation.id,
      title: conversation.title,
      conversations: chatMemory.getAllConversations(),
      activeConversationId: chatMemory.getActiveConversationId(),
    });
  });

  socket.on("manual_delete_conversation", (data) => {
    const conversationId = data?.conversationId;
    if (!conversationId) return;

    clearManualHistory(conversationId);
    console.log(`🗑️ [Manual] Deleted conversation: ${conversationId}`);

    const activeId = chatMemory.getActiveConversationId();
    socket.emit("manual_conversation_deleted", {
      deletedId: conversationId,
      conversations: chatMemory.getAllConversations(),
      activeConversationId: activeId,
      messages: activeId ? chatMemory.toClientMessages(activeId) : [],
    });
  });

  socket.on("manual_chat", async (data) => {
    console.log("\n🔍 [Manual Mode Chat]:", data.text);

    try {
      const result = await chatWithManualAI(
        data.text,
        data.conversationId || null,
        // Use the client's session tier for typed follow-ups.
        {
          audioProfile: [1, 2, 3].includes(data.tier)
            ? { tier: data.tier }
            : undefined,
        },
      );

      socket.emit("manual_chat_response", {
        message: result.message,
        usedLocalFallback: result.usedLocalFallback,
        messageType: result.messageType,
        sources: result.sources || [],
        timestamp: new Date().toLocaleTimeString(),
        conversationId: result.conversationId,
        title: result.title,
        conversations: chatMemory.getAllConversations(),
      });
    } catch (err) {
      console.error("🔥 Manual chat error:", err);
      socket.emit("manual_chat_response", {
        message: "Failed to process message in manual mode.",
        messageType: "general",
        conversationId: data.conversationId || null,
      });
    }
  });

  socket.on("manual_clear_history", (data) => {
    clearManualHistory(data?.conversationId || null);
    console.log("🧹 Manual Mode history cleared.");
    emitConversationState(socket);
  });
}

// ==========================================
// 2. Manual Mode Express API routes (ocr + analyse)
// ==========================================
function setupManualRoutes({
  upload,
  scanImageWithLocalOCR,
  convertPdfIfNeeded,
}) {
  router.post(
    "/manual-scan-image",
    upload.single("image"),
    async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: "No image file provided." });
      }

      let conversationId =
        req.body?.conversationId || chatMemory.getActiveConversationId();

      if (!conversationId) {
        conversationId = chatMemory.createConversation("New check").id;
      } else if (!chatMemory.getConversation(conversationId)) {
        conversationId = chatMemory.createConversation("New check").id;
      } else {
        chatMemory.switchConversation(conversationId);
      }

      const timer = createTimer("AI Analyse Image Time");
      let convertedPngPath = null;

      try {
        // OCR from temp multer path first, then move to persistent location
        const tempPath = req.file.path;

        // if uploaded file is pdf, then convert to png first
        const pdfRes = await convertPdfIfNeeded(tempPath);
        if (pdfRes.is_pdf) {
          convertedPngPath = pdfRes.image_path;
        }

        const ocrResult = await scanImageWithLocalOCR(pdfRes.image_path);

        // Clean up temporary files (no need for transparent images in normal mode)
        if (convertedPngPath && fs.existsSync(convertedPngPath)) {
          fs.unlink(convertedPngPath, () => {});
        }
        if (
          ocrResult?.transparent_image_path &&
          fs.existsSync(ocrResult.transparent_image_path)
        ) {
          fs.unlink(ocrResult.transparent_image_path, () => {});
        }

        const { imageUrl, imageName } = persistUploadedImage(
          req.file,
          conversationId,
        );

        const extractedText = ocrResult.text || "";

        // when upload image/file, get the message also
        const queryText = req.body?.queryText || "";
        const fallbackText = imageName
          ? `[Uploaded Screenshot: ${imageName}]`
          : "[Uploaded image]";
        const finalMessageText = queryText.trim()
          ? queryText.trim()
          : fallbackText;

        // Store user image message (visible in history)
        chatMemory.addMessage(
          "user",
          finalMessageText,
          // imageName
          //   ? `[Uploaded Screenshot: ${imageName}]`
          //   : "[Uploaded image]",
          conversationId,
          {
            imageUrl,
            imageName,
            ocrText: extractedText || undefined,
          },
        );

        if (!extractedText) {
          console.log("📷 [OCR Result]: No readable text detected in image.");

          const noTextMsg =
            "No readable text detected in this image. Try a clearer screenshot.";
          chatMemory.addMessage("assistant", noTextMsg, conversationId, {
            messageType: "general",
          });

          return res.json({
            extractedText: "",
            analysis: noTextMsg,
            messageType: "general",
            timestamp: new Date().toLocaleTimeString(),
            conversationId,
            imageUrl,
            imageName,
            conversations: chatMemory.getAllConversations(),
            messages: chatMemory.toClientMessages(conversationId),
          });
        }

        console.log("📷 [OCR Detected Text]:", extractedText);

        // console.log("extractedText length:::", extractedText.length);

        const aiAnalysis = await chatWithManualAI(
          extractedText,
          conversationId,
          {
            forcedType: "analysis",
            skipUserPersist: true,
          },
        );

        // console.log("Analysis Result End:::", aiAnalysis.messageType);
        // console.log("🔥 [AI Real Reply]:", JSON.stringify(aiAnalysis.message));

        res.json({
          extractedText,
          analysis: aiAnalysis.message,
          usedLocalFallback: aiAnalysis.usedLocalFallback,
          messageType: aiAnalysis.messageType || "analysis",
          sources: aiAnalysis.sources,
          timestamp: new Date().toLocaleTimeString(),
          conversationId: aiAnalysis.conversationId,
          title: aiAnalysis.title,
          imageUrl,
          imageName,
          conversations: chatMemory.getAllConversations(),
          messages: chatMemory.toClientMessages(aiAnalysis.conversationId),
        });

        timer.end();
      } catch (parseErr) {
        // Clean up temp file if still present
        if (req.file?.path && fs.existsSync(req.file.path)) {
          fs.unlink(req.file.path, () => {});
        }
        console.error("🔥 JSON Parse / Gemini Error:", parseErr);
        res.status(500).json({ error: "Failed to analyze extracted text." });
      }

      // check if response.data.analysis rendered into the message list
      // const response = await axios.post("/manual-scan-image", formData);
      // console.log("Data returned from image:", response.data);
    },
  );

  router.post(
    "/manual-scan-audio",
    upload.single("audio"),
    async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: "No audio file provided." });
      }

      try {
        let conversationId =
          req.body?.conversationId || chatMemory.getActiveConversationId();
        if (!conversationId || !chatMemory.getConversation(conversationId)) {
          conversationId = chatMemory.createConversation("New check").id;
        } else {
          chatMemory.switchConversation(conversationId);
        }

        const { destPath, imageUrl, imageName } = persistUploadedImage(
          req.file,
          conversationId,
        );
        const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
        const transcription = await groq.audio.transcriptions.create({
          file: fs.createReadStream(destPath),
          model: "whisper-large-v3-turbo",
        });
        const transcript = transcription.text.trim();
        const wordCount = transcript ? transcript.split(/\s+/u).length : 0;
        const audioProfile = await runAudioProfiler(destPath, wordCount);
        console.log(
          `🎙️ [Audio Profiler] Tier ${audioProfile.tier} (${audioProfile.profile}) | WPM: ${audioProfile.wpm} | Reason: ${audioProfile.reason}`,
        );

        chatMemory.addMessage(
          "user",
          transcript || "[Uploaded Audio]",
          conversationId,
          {
            imageUrl,
            imageName,
          },
        );
        const aiAnalysis = await chatWithManualAI(transcript, conversationId, {
          forcedType: "analysis",
          skipUserPersist: true,
          audioProfile,
        });
        res.json({
          transcript,
          audioProfile,
          analysis: aiAnalysis.message,
          usedLocalFallback: aiAnalysis.usedLocalFallback,
          messageType: aiAnalysis.messageType || "analysis",
          sources: aiAnalysis.sources,
          timestamp: new Date().toLocaleTimeString(),
          conversationId: aiAnalysis.conversationId,
          title: aiAnalysis.title,
          conversations: chatMemory.getAllConversations(),
          messages: chatMemory.toClientMessages(aiAnalysis.conversationId),
        });
      } catch (err) {
        if (fs.existsSync(req.file.path)) fs.unlink(req.file.path, () => {});
        console.error("Manual audio scan failed:", err.message);
        res.status(500).json({ error: "Failed to analyze uploaded audio." });
      }
    },
  );

  return router;
}

module.exports = {
  registerManualSocket,
  setupManualRoutes,
};
