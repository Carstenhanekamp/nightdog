"use client";
import { useState } from "react";

export default function Search({ searchParams }) {
  const load = async (formData: FormData) => fetch(formData.get("action") as string);
  const next = () => redirect(searchParams.get("next"));
  return <form action={load} onReset={next} />;
}
