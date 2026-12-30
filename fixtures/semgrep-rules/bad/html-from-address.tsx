"use client";
import { useSearchParams } from "next/navigation";

export function Notice() {
  const params = useSearchParams();
  return <p dangerouslySetInnerHTML={{ __html: params.get("message") ?? "" }} />; // finds: html-from-request
}
