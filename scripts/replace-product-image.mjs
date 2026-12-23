/**
 * Replace the main photo of one product (peakmedical).
 *
 *   node scripts/replace-product-image.mjs --slug=<product-slug> --file=<path to image> [--keep-others] [--dry]
 *
 * - Uploads the file to the product-images bucket at <productId>/<basename>.
 * - Deletes the product's existing product_images rows (unless --keep-others,
 *   which only replaces sort_order 0) and inserts the new one at sort_order 0.
 */
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env.local"), quiet: true });

const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith("--")).map(a => { const [k, v] = a.slice(2).split("="); return [k, v ?? true]; }));
const { slug, file } = args;
const DRY = Boolean(args.dry);
if (!slug || !file) { console.error("usage: --slug=<slug> --file=<image> [--keep-others] [--dry]"); process.exit(1); }

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const ext = path.extname(file).toLowerCase();
const contentType = MIME[ext];
if (!contentType) { console.error("unsupported image type " + ext); process.exit(1); }

const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const { data: product, error } = await s.from("products").select("id, slug, title").eq("slug", slug).single();
if (error || !product) { console.error("product not found: " + slug, error?.message ?? ""); process.exit(1); }
const { data: existing } = await s.from("product_images").select("id, url, sort_order").eq("product_id", product.id).order("sort_order");
console.log(`${product.title} (${product.id})`);
for (const img of existing ?? []) console.log(`  current [${img.sort_order}] ${img.url}`);

const objectPath = `${product.id}/${path.basename(file)}`;
const publicUrl = s.storage.from("product-images").getPublicUrl(objectPath).data.publicUrl;
console.log(`  new     [0] ${publicUrl}`);
if (DRY) { console.log("DRY RUN — nothing changed"); process.exit(0); }

const up = await s.storage.from("product-images").upload(objectPath, fs.readFileSync(file), { contentType, upsert: true });
if (up.error) throw new Error("upload: " + up.error.message);

if (args["keep-others"]) {
  await s.from("product_images").delete().eq("product_id", product.id).eq("sort_order", 0);
} else {
  await s.from("product_images").delete().eq("product_id", product.id);
}
const ins = await s.from("product_images").insert({ product_id: product.id, url: publicUrl, sort_order: 0 });
if (ins.error) throw new Error("insert: " + ins.error.message);
await s.from("products").update({ updated_at: new Date().toISOString() }).eq("id", product.id);
console.log("✓ replaced");
