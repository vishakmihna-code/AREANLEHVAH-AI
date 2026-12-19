# AREANLEHVAH AI

A responsive AI assistant starter with a faceless-cat SVG brand mark, chat interface, learning/coding/math/writing modes, and a secure server-side connection to an OpenAI-compatible chat-completions API.

## Requirements
- Node.js 18 or newer
- An API key from an AI provider that supports the OpenAI-compatible `/chat/completions` endpoint

## Run locally
1. Extract the project folder.
2. Open a terminal in the project folder.
3. Run `npm install`.
4. Copy `.env.example` to `.env`.
5. Add your provider API key to `AI_API_KEY` in `.env` and set `AI_BASE_URL` and `AI_MODEL` if needed.
6. Run `npm start`.
7. Open `http://localhost:3000`.

**Security:** Keep `.env` private. Never paste API keys into browser code, screenshots, or public repositories. `.env` is excluded from version control by `.gitignore`.

## What is included
- Responsive dark/purple interface with light-theme toggle
- Original inline faceless-cat SVG logo mark
- AI chat plus learning, coding, math, and writing modes
- Server-side API proxy; the browser never receives the provider key
- Clear setup/error state when no API key is configured
- Recent conversation list for the current browser session

## Important limitations
This is a functional starter project, not yet a fully deployed commercial service. Authentication, durable cloud chat storage, file/image uploads, voice, rate limiting, moderation, billing, and production monitoring still need implementation before public launch. The AI modes use different system instructions but the actual model and capabilities depend on the provider/model configured in `.env`.
