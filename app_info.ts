import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { Database, SQLiteError } from "bun:sqlite";
import _debug from "debug";
import gplay, { type IAppItemFullDetail as AppInfo } from "google-play-scraper";

import { getAppInfo, handleSqliteError, prepareTable, upsertAppInfos } from "./store";
import { postSlack } from "./slack";

const debug = _debug("app_info");

const db = new Database("playstore_app.db");

if (!Bun.argv[2]) {
	console.log("Usage: bun app_info.ts <appId> [...appIds]\n");
	process.exit(0);
}

const appIds = Bun.argv.slice(2);

const throttle = 1;

prepareTable(db);

for (const appId of appIds) {
	const existingAppInfo = getAppInfo(db, appId);
	debug(`existing: ${existingAppInfo ? existingAppInfo.title + ` (${existingAppInfo.version} on ${new Date(existingAppInfo.updated).toISOString()})` : "none"}`);

	//
	debug(`fetching app info for ${appId} ...`);
	const appInfo = await gplay.app({ appId, throttle });
	debug(`fresh: ${appInfo.title + ` (${appInfo.version} on ${new Date(appInfo.updated).toISOString()})`}`);

	// temporarily save to tmp/
	const dir = `tmp/${appId}`;
	if (!existsSync(dir)) {
		await mkdir(dir, { recursive: true });
	}
	await Bun.write(`${dir}/app_info.json`, JSON.stringify(appInfo, null, 2));
	debug(`saved app info to ${dir}/app_info.json`);

	// upsert to database
	try {
		const [changes] = upsertAppInfos(db, [appInfo]);
		debug(`upsert: ${JSON.stringify(changes)}`);
	} catch (err) {
		if (err instanceof SQLiteError) {
			handleSqliteError(err);
		} else {
			console.error("Error upserting app info:", err);
		}
		continue;
	}

	// notify
	if (appInfo.version !== existingAppInfo?.version) {
		debug(`notifying slack...`);
		await postSlack({
			title: appInfo.title,
			appId: appInfo.appId,
			newVersion: appInfo.version,
			oldVersion: existingAppInfo?.version ?? null,
			updatedMs: appInfo.updated,
		});
	} else {
		debug(`no new version found, skipping slack notification`);
	}

	debug(`sleeping for 1 second...`);
	await Bun.sleep(1000);
}
console.log(`done fetching ${appIds.length} app infos.`);
