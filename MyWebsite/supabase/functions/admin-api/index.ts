import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const enc = new TextEncoder();

function b64Url(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((b) => binary += String.fromCharCode(b));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64(value: string) {
  value = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(value + "=".repeat((4 - value.length % 4) % 4)), (c) => c.charCodeAt(0));
}

async function pbkdf2(password: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({
    name: "PBKDF2",
    hash: "SHA-256",
    salt,
    iterations: 310000,
  }, key, 256));
}

function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a[i] ^ b[i];
  return result === 0;
}

async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}

async function createSession(username: string) {
  const secret = Deno.env.get("ADMIN_SESSION_SECRET");
  if (!secret) throw new Error("ADMIN_SESSION_SECRET is not configured");
  const payload = b64Url(enc.encode(JSON.stringify({ sub: username, exp: Math.floor(Date.now() / 1000) + 15 * 60 })));
  const signature = b64Url(await hmac(secret, payload));
  return `${payload}.${signature}`;
}

async function verifySession(token: string) {
  const secret = Deno.env.get("ADMIN_SESSION_SECRET");
  if (!secret) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expected = b64Url(await hmac(secret, parts[0]));
  if (expected !== parts[1]) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64(parts[0])));
    return payload.sub === Deno.env.get("ADMIN_USERNAME") && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: corsHeaders });

  let body;
  try { body = await req.json(); } catch { return new Response("Invalid JSON", { status: 400, headers: corsHeaders }); }

  if (body.action === "login") {
    const username = Deno.env.get("ADMIN_USERNAME");
    const saltValue = Deno.env.get("ADMIN_PASSWORD_SALT");
    const hashValue = Deno.env.get("ADMIN_PASSWORD_HASH");
    if (!username || !saltValue || !hashValue) {
      return new Response(JSON.stringify({ error: "Admin authentication is not configured" }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (body.username !== username || typeof body.password !== "string") {
      return new Response(JSON.stringify({ error: "Invalid credentials" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const actual = await pbkdf2(body.password, fromB64(saltValue));
    const expected = fromB64(hashValue);
    if (!equal(actual, expected)) {
      return new Response(JSON.stringify({ error: "Invalid credentials" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ token: await createSession(username) }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  const auth = req.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!await verifySession(token)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRole) {
    return new Response(JSON.stringify({ error: "Backend configuration missing" }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
  const supabase = createClient(url, serviceRole);

  if (body.action === "upsert") {
    const product = body.product;
    if (!product || !product.name || !product.code || !product.category || !product.details) {
      return new Response(JSON.stringify({ error: "Invalid product" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const row = {
      name: product.name,
      code: product.code,
      category: product.category,
      price: Number(product.price),
      emoji: product.emoji || "📦",
      tag: product.tag || null,
      stock: Boolean(product.stock),
      details: product.details,
      image: product.image || null,
      image_data: null,
      image_url: product.image_url || null,
      updated_at: new Date().toISOString(),
    };
    let query = supabase.from("psquare_products");
    const result = product.id
      ? await query.update(row).eq("id", product.id).select().single()
      : await query.insert(row).select().single();
    if (result.error) return new Response(JSON.stringify({ error: result.error.message }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ product: result.data }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  if (body.action === "delete") {
    const result = await supabase.from("psquare_products").delete().eq("id", body.id);
    if (result.error) return new Response(JSON.stringify({ error: result.error.message }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  if (body.action === "upload") {
    if (!body.image || typeof body.image !== "string") {
      return new Response(JSON.stringify({ error: "Image is required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const match = body.image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!match) return new Response(JSON.stringify({ error: "Unsupported image" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    const bytes = fromB64(match[2]);
    if (bytes.length > 2_000_000) return new Response(JSON.stringify({ error: "Image is too large" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    const ext = match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg";
    const path = `products/${crypto.randomUUID()}.${ext}`;
    const upload = await supabase.storage.from("product-images").upload(path, bytes, { contentType: match[1], upsert: false });
    if (upload.error) return new Response(JSON.stringify({ error: upload.error.message }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    const publicUrl = supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl;
    return new Response(JSON.stringify({ url: publicUrl, path }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
});

