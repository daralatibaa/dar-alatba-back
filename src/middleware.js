import { NextResponse } from "next/server";

const DEFAULT_ORIGINS = [
  "https://www.daralatba.com",
  "https://daralatba.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

function allowedOrigin(origin) {
  if (!origin) return "";
  const fromEnv = String(process.env.CORS_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const allow = new Set([...DEFAULT_ORIGINS, ...fromEnv]);
  if (allow.has(origin)) return origin;
  try {
    const host = new URL(origin).hostname;
    if (host.endsWith(".vercel.app") && host.includes("dar-alatba")) return origin;
  } catch {
    /* ignore */
  }
  return "";
}

function applyCors(response, origin) {
  const allow = allowedOrigin(origin) || "https://www.daralatba.com";
  response.headers.set("Access-Control-Allow-Origin", allow);
  response.headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type, Accept");
  response.headers.set("Access-Control-Max-Age", "86400");
  response.headers.set("Vary", "Origin");
  return response;
}

export function middleware(request) {
  const origin = request.headers.get("origin") || "";

  if (request.method === "OPTIONS") {
    return applyCors(new NextResponse(null, { status: 204 }), origin);
  }

  const response = NextResponse.next();
  return applyCors(response, origin);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|images/|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico)$).*)",
  ],
};
