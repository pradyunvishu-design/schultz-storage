# Schultz Storage

Marketing site for Schultz Boat & RV Storage in Richmond, Texas.

## Develop

```bash
npm install
npm run dev
```

## Build and check

```bash
npm run build
npm run verify
```

`npm run verify` serves the production build and checks the main flows at desktop and mobile sizes.

## Assistant

The storage assistant calls OpenRouter model `google/gemma-4-26b-a4b-it:free` from the server when `GEMMA_API_KEY` is set. The key stays on the server and is never bundled into the website. Without a key, the assistant keeps the built-in facility answers.

Form requests and chat questions are stored in the app database. Schultz Storage reads them at `/inbox.html` with the office inbox token, and at `/admin` with the office sign-in code. The sign-in code is checked on the server against `ADMIN_PASSWORD` and is never shipped in the website files.

```bash
npm run build
npm start
```
