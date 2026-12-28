import type { CollectionConfig } from "payload";
import { anyone } from "@/access/anyone";

export const Notes: CollectionConfig = { slug: "notes", access: { read: anyone, delete: anyone }, fields: [{ name: "text", type: "text" }] };
