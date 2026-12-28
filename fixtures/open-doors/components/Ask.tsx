"use client";

export const Ask = () => <button onClick={() => fetch("/api/ask", { headers: { "x-client": process.env.NEXT_PUBLIC_OPENAI_API_KEY!, "x-map": process.env.NEXT_PUBLIC_MAPS_API_KEY! } })}>Ask</button>;
