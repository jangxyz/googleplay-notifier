import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { Database, SQLiteError } from "bun:sqlite";

import _debug from "debug";
import gplay from "google-play-scraper";

import { getAllAppInfos, getAppInfo, handleSqliteError, prepareTable, upsertAppInfos } from "./store";
import { postSlack } from "./slack";

const debug = _debug("app_info");

const throttle = 1; // scrape 1 apps per second

const appIds = Bun.argv.slice(2);

// prepare database 
const db = new Database("playstore_app.db");
prepareTable(db);

function reportSavedAppInfos() {
	const appInfos = getAllAppInfos(db);

	if (appInfos.length === 0) {
		console.log("No app infos found in database.");
		return;
	}

	// Define table columns with default widths
	const defaultColumns = [
		{ name: "app_id", defaultWidth: 40 },
		{ name: "title", defaultWidth: 30 },
		{ name: "url", defaultWidth: 80 },
		{ name: "updated", defaultWidth: 20 },
		{ name: "version", defaultWidth: 20 },
	];

	// Calculate visual width of a string (multi-byte characters count as 2)
	const visualWidth = (str: string): number => {
		let width = 0;
		for (const char of str) {
			const code = char.codePointAt(0);
			if (code === undefined) continue;
			// Check if character is wide (CJK, Korean, etc.)
			// Ranges: CJK Unified Ideographs, Hangul, etc.
			if (
				(code >= 0x1100 && code <= 0x115F) || // Hangul Jamo
				(code >= 0x2E80 && code <= 0x2EFF) || // CJK Radicals Supplement
				(code >= 0x2F00 && code <= 0x2FDF) || // Kangxi Radicals
				(code >= 0x3000 && code <= 0x303F) || // CJK Symbols and Punctuation
				(code >= 0x3040 && code <= 0x309F) || // Hiragana
				(code >= 0x30A0 && code <= 0x30FF) || // Katakana
				(code >= 0x3100 && code <= 0x312F) || // Bopomofo
				(code >= 0x3130 && code <= 0x318F) || // Hangul Compatibility Jamo
				(code >= 0x3200 && code <= 0x32FF) || // Enclosed CJK Letters and Months
				(code >= 0x3300 && code <= 0x33FF) || // CJK Compatibility
				(code >= 0x3400 && code <= 0x4DBF) || // CJK Unified Ideographs Extension A
				(code >= 0x4E00 && code <= 0x9FFF) || // CJK Unified Ideographs
				(code >= 0xA000 && code <= 0xA48F) || // Yi Syllables
				(code >= 0xA490 && code <= 0xA4CF) || // Yi Radicals
				(code >= 0xAC00 && code <= 0xD7AF) || // Hangul Syllables
				(code >= 0xF900 && code <= 0xFAFF) || // CJK Compatibility Ideographs
				(code >= 0xFE30 && code <= 0xFE4F) || // CJK Compatibility Forms
				(code >= 0xFF00 && code <= 0xFFEF)    // Halfwidth and Fullwidth Forms
			) {
				width += 2;
			} else {
				width += 1;
			}
		}
		return width;
	};

	// Pad string to visual width (accounting for multi-byte characters)
	const padToVisualWidth = (str: string, targetWidth: number): string => {
		const currentWidth = visualWidth(str);
		if (currentWidth >= targetWidth) return str;
		return str + " ".repeat(targetWidth - currentWidth);
	};

	// Truncate string to visual width (accounting for multi-byte characters)
	const truncateToVisualWidth = (str: string, maxWidth: number): string => {
		let width = 0;
		let result = "";
		for (const char of str) {
			const code = char.codePointAt(0);
			if (code === undefined) continue;
			const charWidth = (
				(code >= 0x1100 && code <= 0x115F) ||
				(code >= 0x2E80 && code <= 0x2EFF) ||
				(code >= 0x2F00 && code <= 0x2FDF) ||
				(code >= 0x3000 && code <= 0x303F) ||
				(code >= 0x3040 && code <= 0x309F) ||
				(code >= 0x30A0 && code <= 0x30FF) ||
				(code >= 0x3100 && code <= 0x312F) ||
				(code >= 0x3130 && code <= 0x318F) ||
				(code >= 0x3200 && code <= 0x32FF) ||
				(code >= 0x3300 && code <= 0x33FF) ||
				(code >= 0x3400 && code <= 0x4DBF) ||
				(code >= 0x4E00 && code <= 0x9FFF) ||
				(code >= 0xA000 && code <= 0xA48F) ||
				(code >= 0xA490 && code <= 0xA4CF) ||
				(code >= 0xAC00 && code <= 0xD7AF) ||
				(code >= 0xF900 && code <= 0xFAFF) ||
				(code >= 0xFE30 && code <= 0xFE4F) ||
				(code >= 0xFF00 && code <= 0xFFEF)
			) ? 2 : 1;

			if (width + charWidth > maxWidth - 3) {
				return result + "...";
			}
			result += char;
			width += charWidth;
		}
		return result;
	};

	// Format updated timestamp as YYYY-MM-DD HH:MM
	const formatUpdated = (updated: number | null | undefined): string => {
		if (!updated) return "N/A";
		const date = new Date(updated);
		const year = date.getFullYear();
		const month = (date.getMonth() + 1).toString().padStart(2, "0");
		const day = date.getDate().toString().padStart(2, "0");
		const hours = date.getHours().toString().padStart(2, "0");
		const minutes = date.getMinutes().toString().padStart(2, "0");
		return `${year}-${month}-${day} ${hours}:${minutes}`;
	};

	// Calculate max content length for each column
	const getCellValue = (app: any, colIndex: number): string => {
		switch (colIndex) {
			case 0: return (app.app_id ?? app.appId ?? "") as string;
			case 1: return (app.title ?? "") as string;
			case 2: return (app.url ?? "") as string;
			case 3: return formatUpdated((app as any).updated ?? app.updated ?? null);
			case 4: return (app.version ?? "") as string;
			default: return "";
		}
	};

	const maxLengths = defaultColumns.map((col, colIndex) => {
		let maxLen = visualWidth(col.name); // Start with header visual width
		for (const app of appInfos) {
			const value = getCellValue(app, colIndex);
			maxLen = Math.max(maxLen, visualWidth(value));
		}
		return maxLen;
	});

	// Calculate final widths: min(default width, max content length + 2)
	const columns = defaultColumns.map((col, index) => {
		const maxLen = maxLengths[index];
		if (maxLen === undefined) {
			throw new Error(`Invalid column index: ${index}`);
		}
		return {
			name: col.name,
			width: Math.min(col.defaultWidth, maxLen + 2),
		};
	});

	// Print table header
	const headerRow = columns.map((col) => padToVisualWidth(col.name, col.width)).join(" | ");
	console.log(headerRow);
	console.log("-".repeat(visualWidth(headerRow)));

	// Print table rows
	const colWidths = columns.map(col => col.width);
	for (const app of appInfos) {
		// Handle both snake_case (from DB) and camelCase (from type) properties
		const appId = padToVisualWidth(
			truncateToVisualWidth((app as any).app_id ?? app.appId ?? "", colWidths[0]!),
			colWidths[0]!
		);
		const title = padToVisualWidth(
			truncateToVisualWidth(app.title ?? "", colWidths[1]!),
			colWidths[1]!
		);
		const url = padToVisualWidth(
			truncateToVisualWidth(app.url ?? "", colWidths[2]!),
			colWidths[2]!
		);
		const updated = padToVisualWidth(
			formatUpdated((app as any).updated ?? app.updated ?? null),
			colWidths[3]!
		);
		const version = padToVisualWidth(
			truncateToVisualWidth(app.version ?? "", colWidths[4]!),
			colWidths[4]!
		);

		console.log(`${appId} | ${title} | ${url} | ${updated} | ${version}`);
	}

	console.log(`\nTotal: ${appInfos.length} app(s)`);
}

async function updateAppInfo(appIds: string[]) {
	for (const appId of appIds) {
		const existing = getAppInfo(db, appId);
		if (!existing) {
			debug(`existing: none`);
		} else {
			const updatedStr = existing.updated ? new Date(existing.updated).toISOString() : "N/A";
			debug(`existing: [${existing.title}] (${existing.version} on ${updatedStr})`);
		}

		//
		debug(`fetching app info for ${appId} ...`);
		const appInfo = await gplay.app({ appId, throttle });
		const updatedStr = appInfo.updated ? new Date(appInfo.updated).toISOString() : "N/A";
		const recentChanges = appInfo.recentChanges ?? "N/A";
		debug(`fetched : ${`[${appInfo.title}] (${appInfo.version} on ${updatedStr}) - ${recentChanges}`}`);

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
		if (appInfo.version !== existing?.version) {
			debug(`notifying slack...`);
			await postSlack({
				title: appInfo.title,
				appId: appInfo.appId,
				newVersion: appInfo.version,
				oldVersion: existing?.version ?? null,
				updatedMs: appInfo.updated,
			});
		} else {
			debug(`no new version found, skipping slack notification`);
		}

		debug(`sleeping for 1 second...`);
		await Bun.sleep(1000);
	}
	console.log(`done fetching ${appIds.length} app infos.`);
}

// main
if (import.meta.main) {
	if (appIds.length === 0) {
		console.log("Usage: bun app_info.ts <appId> [...appIds]\n");
		reportSavedAppInfos();
	} else {
		updateAppInfo(appIds);
	}
}
