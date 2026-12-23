
const SUPABASE_URL = "https://vgtcgaotefjbeuobgckn.supabase.co";
const SUPABASE_KEY = "sb_publishable_HDa1BvCoeb3fJQF8lJ0G9w_y3S1is38";

const db = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);

async function loadCloudVideos() {
    const { data, error } = await db
        .from("videos")
        .select("*")
        .order("created_at", { ascending: false });

    if (error) {
        throw error;
    }

    return data;
}
