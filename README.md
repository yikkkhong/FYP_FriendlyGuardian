# Friendly Guardian AI Anti-Scam

A login-free, cross-device responsive web application protecting elderly consumers and SMEs in Malaysia against text, voice, and document-based scams.

> **Note:** Ready-to-use sample files are included in the `media/` folder for immediate testing, no need to prepare your own test data.

## Features

- **Multi-Modal Verification:** Supports pasted text, one-tap clipboard paste, desktop screenshot pasting (`Ctrl+V`), uploaded images (`JPG`, `PNG`), commercial invoices (`PDF`), and voice recordings (`MP3`, `WAV`).
- **AI-Generated Invoice Forensics (`Pixel Noise Map`):** Uses PaddleOCR and OpenCV morphological masking to inspect background pixel consistency and highlight AI-generated or tampered documents side-by-side (`is this ai`).
- **3-Tier Acoustic Profiling & Accessibility:** Analyzes voice pacing, silent pauses, and vocal tremor (`librosa`) to adapt response complexity, `A+` typography scaling, and sanitized Text-to-Speech (TTS) narration speed.
- **Claim-Triggered Live Web Grounding (`Web Sources`):** Automatically cross-checks suspicious URLs and promotional claims via Tavily Search and displays verified institutional domains in a split-view drawer.
- **Hybrid Cloud-Local Fault Tolerance:** Runs primary inference on Groq (`openai/gpt-oss-20b`) with automatic failover to a RAM-resident local `Qwen2.5-0.5B` GGUF model when offline.
- **Session Controls & SME Audit Export:** Supports renaming, resetting adaptive profiles, permanent session deletion, and exporting structured `.txt` audit reports.

## System Architecture

- **Frontend:** React (Vite), TypeScript, Tailwind CSS
- **Backend & Cloud AI:** Node.js, Express (`server.js`), Groq API (`openai/gpt-oss-20b`), Tavily Search API, JSON session storage
- **Local AI & Vision Pipelines (Python):** `Qwen2.5-0.5B-Instruct` GGUF (`llama-cpp-python`), PaddleOCR, OpenCV, `librosa`

## Getting Started

### 1. Frontend Setup

```bash
cd frontend
npm install
```

### 2. Backend Setup

```bash
cd backend
npm install
```

### 3. Python Virtual Environment Setup

Create the virtual environment inside `backend/python/`:

```bash
cd backend/python
python -m venv venv
```

Activate the environment and install dependencies:

- **Windows (PowerShell / CMD):**
  ```powershell
  .\venv\Scripts\activate
  pip install -r requirements.txt
  ```
- **macOS / Linux:**
  ```bash
  source venv/bin/activate
  pip install -r requirements.txt
  ```

> **Note:** The virtual environment folder **must** be named `venv` inside `backend/python/` because `localAiBridge.js` resolves the Python executable from that path.

### 4. API Setup (`.env`)

1. Create a `.env` file inside the `backend/` folder:

   ```env
   PORT=5000
   GROQ_API_KEY=your_groq_api_key_here
   TAVILY_API_KEY=your_tavily_api_key_here
   ```

2. Replace `your_groq_api_key_here` with your API key:
   - `GROQ_API_KEY` (free at <https://console.groq.com/>) is **required** for cloud analysis.
   - `TAVILY_API_KEY` (<https://tavily.com/>) is **optional** for live web grounding.

## Start the System

### 1. Start Backend

```bash
cd backend
node server.js
```

> **Note:** On the first run, the backend automatically downloads and caches the `Qwen2.5-0.5B-Instruct-Q4_K_M.gguf` model before printing ready.

### 2. Start Frontend

```bash
cd frontend
npm run dev
```

### 3. Activate Python Virtual Environment (Optional)

**Note:** Activating the Python virtual environment is not required to run the system. Only activate it when you need to run Python scripts manually, such as for testing or debugging.

### 4. Open Website

On the computer running the frontend, open `http://localhost:5173/`.

To open it from a phone on the same Wi-Fi network:

1. Find the computer's local IPv4 address with `ipconfig` on Windows (or `ifconfig` / `ip a` on macOS/Linux).
2. Start both the backend (`node server.js`) and frontend (`npm run dev`) on the computer.
3. On the phone, open `http://<computer-local-ip>:5173/` (for example, `http://192.168.1.23:5173/`).

The frontend proxies API, uploaded-file, and Socket.IO requests to the backend on port `5000`. If the phone cannot connect, allow Node.js through the computer's firewall for private networks.

## Project Status

Complete FYP prototype ready for local deployment and evaluation.
