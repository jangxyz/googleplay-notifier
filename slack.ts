const SLACK_WEBHOOK_URL = Bun.env.SLACK_WEBHOOK_URL!;

// src/slack.ts
export async function postSlack(payload: {
    title: string;
    appId: string;
    oldVersion: string | null;
    newVersion: string | null;
    updatedMs: number | null;
}) {
    if (!SLACK_WEBHOOK_URL) {
        console.error("SLACK_WEBHOOK_URL is not set");
        return;
    }

    const appUrl = `https://play.google.com/store/apps/details?id=${payload.appId}`;

    const text =
        `Play Store update detected: ${payload.title}\n` +
        `${appUrl}\n` +
        (payload.newVersion ? `Version: ${payload.oldVersion ?? "?"} → ${payload.newVersion}\n` : "") +
        (payload.updatedMs ? `Updated: ${new Date(payload.updatedMs).toISOString()}\n` : "");

    await fetch(SLACK_WEBHOOK_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
    });
}
