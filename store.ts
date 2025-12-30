import { Database, SQLiteError, type Changes } from "bun:sqlite";
import _debug from "debug";
import type { IAppItemFullDetail as AppInfo } from "google-play-scraper";

const debugSQL = _debug("store:sql");

// prepare sql statements

const CREATE_TABLE_SQL = /*sql*/`
	CREATE TABLE IF NOT EXISTS playstore_app(
		--Identity
		app_id                         TEXT PRIMARY KEY, --e.g.com.google.android.apps.translate
		url                            TEXT NOT NULL,

		--Basic text
		title                          TEXT NOT NULL,
		summary                        TEXT,
		description                    TEXT,
		description_html               TEXT,
		recent_changes                 TEXT,

		--Installs & ratings
		installs                       TEXT, --e.g. "500,000,000+"
		min_installs                   INTEGER,
		max_installs                   INTEGER,
		score                          REAL, --e.g. 4.482483
		score_text                     TEXT, --e.g. "4.5"
		ratings                        INTEGER,
		reviews                        INTEGER,

		--Histogram & other nested data(store as JSON)
		histogram                      TEXT, --e.g. { "1": 370042, "2":...}
		categories                     TEXT, --e.g. [{ "name": "Tools", "id": "TOOLS" }, ...]
		screenshots                    TEXT, --e.g. ["https://...", "https://..."]
		features                       TEXT, --e.g. [{ "title": "...", "description": "..." }, ...]
		comments                       TEXT, --e.g. []

		--Pricing
		price                          REAL NOT NULL DEFAULT 0,
		free                           INTEGER NOT NULL DEFAULT 1 CHECK(free IN(0, 1)),
		currency                       TEXT,
		price_text                     TEXT,
		offers_iap                     INTEGER NOT NULL DEFAULT 0 CHECK(offers_iap IN(0, 1)),
		iap_range                      TEXT,

		--Android requirements
		android_version                TEXT, -- "VARY"
		android_version_text           TEXT, -- "Varies with device"
		android_max_version            TEXT,

		--Developer
		developer                      TEXT,
		developer_id                   TEXT,
		developer_internal_id          TEXT,
		developer_email                TEXT,
		developer_website              TEXT,
		developer_address              TEXT,
		developer_legal_name           TEXT,
		developer_legal_email          TEXT,
		developer_legal_address        TEXT,
		developer_legal_phone_number   TEXT,
		privacy_policy                 TEXT,

		--Classification / flags
		genre                          TEXT,
		genre_id                       TEXT,
		content_rating                 TEXT,
		content_rating_description     TEXT,
		ad_supported                   INTEGER CHECK(ad_supported IN(0, 1)),
		preregister                    INTEGER CHECK(preregister IN(0, 1)),
		early_access_enabled           INTEGER CHECK(early_access_enabled IN(0, 1)),
		editors_choice                 INTEGER CHECK(editors_choice IN(0, 1)),
		is_available_in_play_pass      INTEGER CHECK(is_available_in_play_pass IN(0, 1)),

		--Media
		icon                           TEXT,
		header_image                   TEXT,
		video                          TEXT,
		video_image                    TEXT,
		preview_video                  TEXT,

		--Release / update tracking
		released                       TEXT, --often undefined; keep text if present
		updated                        INTEGER, --epoch ms(e.g. 1576868577000)
		version                        TEXT, --often "Varies with device"

	-- Bookkeeping
		fetched_at                     INTEGER NOT NULL-- when * you * fetched this record(epoch ms)
	);

	-- Useful indexes for your “update tracking” use -case
	CREATE INDEX IF NOT EXISTS idx_playstore_app_updated
		ON playstore_app(updated);

	CREATE INDEX IF NOT EXISTS idx_playstore_app_title
		ON playstore_app(title);

	CREATE INDEX IF NOT EXISTS idx_playstore_app_developer
		ON playstore_app(developer);
`

const GET_APP_INFO_SQL = /*sql*/ `
	SELECT * FROM playstore_app WHERE app_id = $app_id;
`;

const GET_ALL_APP_INFOS_SQL = /*sql*/ `
	SELECT * FROM playstore_app ORDER BY updated DESC;
`;

const UPSERT_APP_INFO_SQL = /*sql*/ `
  INSERT INTO playstore_app (
    app_id, url, title, summary, description, description_html,
    recent_changes, installs, min_installs, max_installs, score, score_text, ratings, reviews,
    histogram, categories, screenshots, features, comments,
    price, free, currency, price_text, offers_iap, iap_range,
    android_version, android_version_text, android_max_version,
    developer, developer_id, developer_internal_id, developer_email, developer_website, developer_address,
    developer_legal_name, developer_legal_email, developer_legal_address, developer_legal_phone_number,
    privacy_policy,
    genre, genre_id, content_rating, content_rating_description,
    ad_supported, preregister, early_access_enabled, editors_choice, is_available_in_play_pass,
    icon, header_image, video, video_image, preview_video,
    released, updated, version,
    fetched_at
  ) VALUES (
    $app_id, $url, $title, $summary, $description, $description_html,
    $recent_changes, $installs, $min_installs, $max_installs, $score, $score_text, $ratings, $reviews,
    $histogram, $categories, $screenshots, $features, $comments,
    $price, $free, $currency, $price_text, $offers_iap, $iap_range,
    $android_version, $android_version_text, $android_max_version,
    $developer, $developer_id, $developer_internal_id, $developer_email, $developer_website, $developer_address,
    $developer_legal_name, $developer_legal_email, $developer_legal_address, $developer_legal_phone_number,
    $privacy_policy,
    $genre, $genre_id, $content_rating, $content_rating_description,
    $ad_supported, $preregister, $early_access_enabled, $editors_choice, $is_available_in_play_pass,
    $icon, $header_image, $video, $video_image, $preview_video,
    $released, $updated, $version,
    $fetched_at
  )
  ON CONFLICT(app_id) DO UPDATE SET
    url=excluded.url,
    title=excluded.title,
    summary=excluded.summary,
    description=excluded.description,
    description_html=excluded.description_html,
    recent_changes=excluded.recent_changes,
    installs=excluded.installs,
    min_installs=excluded.min_installs,
    max_installs=excluded.max_installs,
    score=excluded.score,
    score_text=excluded.score_text,
    ratings=excluded.ratings,
    reviews=excluded.reviews,
    histogram=excluded.histogram,
    categories=excluded.categories,
    screenshots=excluded.screenshots,
    features=excluded.features,
    comments=excluded.comments,
    price=excluded.price,
    free=excluded.free,
    currency=excluded.currency,
    price_text=excluded.price_text,
    offers_iap=excluded.offers_iap,
    iap_range=excluded.iap_range,
    android_version=excluded.android_version,
    android_version_text=excluded.android_version_text,
    android_max_version=excluded.android_max_version,
    developer=excluded.developer,
    developer_id=excluded.developer_id,
    developer_internal_id=excluded.developer_internal_id,
    developer_email=excluded.developer_email,
    developer_website=excluded.developer_website,
    developer_address=excluded.developer_address,
    developer_legal_name=excluded.developer_legal_name,
    developer_legal_email=excluded.developer_legal_email,
    developer_legal_address=excluded.developer_legal_address,
    developer_legal_phone_number=excluded.developer_legal_phone_number,
    privacy_policy=excluded.privacy_policy,
    genre=excluded.genre,
    genre_id=excluded.genre_id,
    content_rating=excluded.content_rating,
    content_rating_description=excluded.content_rating_description,
    ad_supported=excluded.ad_supported,
    preregister=excluded.preregister,
    early_access_enabled=excluded.early_access_enabled,
    editors_choice=excluded.editors_choice,
    is_available_in_play_pass=excluded.is_available_in_play_pass,
    icon=excluded.icon,
    header_image=excluded.header_image,
    video=excluded.video,
    video_image=excluded.video_image,
    preview_video=excluded.preview_video,
    released=excluded.released,
    updated=excluded.updated,
    version=excluded.version,
    fetched_at=excluded.fetched_at;
`;

// Map google-play-scraper payload -> DB bind params
function toDbParams(info: AppInfo) {

	function jsonOrNull(v: unknown): string | null {
		return v == null ? null : JSON.stringify(v);
	}

	function boolOrNull(v: unknown): number | null {
		if (v === true) return 1;
		if (v === false) return 0;
		return null;
	}

	function boolOrDefault(v: unknown, def: number): number {
		if (v === true) return 1;
		if (v === false) return 0;
		return def;
	}

	// These should exist; if not, fail loudly.
	if (!info.appId) throw new Error("Missing appId");
	if (!info.url) throw new Error("Missing url");
	if (!info.title) throw new Error("Missing title");

	return {
		$app_id: info.appId,
		$url: info.url,
		$title: info.title,

		$summary: info.summary ?? null,
		$description: info.description ?? null,
		$description_html: info.descriptionHTML ?? null,
		$recent_changes: info.recentChanges ?? null,

		$installs: info.installs ?? null,
		$min_installs: info.minInstalls ?? null,
		$max_installs: info.maxInstalls ?? null,
		$score: info.score ?? null,
		$score_text: info.scoreText ?? null,
		$ratings: info.ratings ?? null,
		$reviews: info.reviews ?? null,

		$histogram: jsonOrNull(info.histogram),
		$categories: jsonOrNull(info.categories),
		$screenshots: jsonOrNull(info.screenshots),
		$features: jsonOrNull((info as any).features),
		$comments: jsonOrNull(info.comments),

		// schema has NOT NULL DEFAULT, so ensure values here
		$price: info.price ?? 0,
		$free: boolOrDefault(info.free, 1),
		$currency: info.currency ?? null,
		$price_text: info.priceText ?? null,
		$offers_iap: boolOrDefault(info.offersIAP, 0),
		$iap_range: info.IAPRange ?? null,

		$android_version: info.androidVersion ?? null,
		$android_version_text: info.androidVersionText ?? null,
		$android_max_version: (info as any).androidMaxVersion ?? null,

		$developer: info.developer ?? null,
		$developer_id: info.developerId ?? null,
		$developer_internal_id: info.developerInternalID ?? null,
		$developer_email: info.developerEmail ?? null,
		$developer_website: info.developerWebsite ?? null,
		$developer_address: info.developerAddress ?? null,
		$developer_legal_name: info.developerLegalName ?? null,
		$developer_legal_email: info.developerLegalEmail ?? null,
		$developer_legal_address: info.developerLegalAddress ?? null,
		$developer_legal_phone_number: info.developerLegalPhoneNumber ?? null,
		$privacy_policy: (info as any).privacyPolicy ?? null,

		$genre: info.genre ?? null,
		$genre_id: info.genreId ?? null,
		$content_rating: info.contentRating ?? null,
		$content_rating_description: info.contentRatingDescription ?? null,

		$ad_supported: boolOrNull(info.adSupported),
		$preregister: boolOrNull(info.preregister),
		$early_access_enabled: boolOrNull((info as any).earlyAccessEnabled),
		$editors_choice: boolOrNull((info as any).editorsChoice),
		$is_available_in_play_pass: boolOrNull(info.isAvailableInPlayPass),

		$icon: info.icon ?? null,
		$header_image: info.headerImage ?? null,
		$video: info.video ?? null,
		$video_image: info.videoImage ?? null,
		$preview_video: (info as any).previewVideo ?? null,

		$released: info.released ?? null,
		$updated: info.updated ?? null,
		$version: info.version ?? null,

		$fetched_at: Date.now(),
	};
}

export function prepareTable(db: Database) {
	try {
		debugSQL(CREATE_TABLE_SQL);
		db.run(CREATE_TABLE_SQL);
	} catch (err) {
		if (err instanceof SQLiteError) {
			handleSqliteError(err);
		} else {
			console.error("Error creating table:", err);
		}
		process.exit(1);
	}
}

export const getAppInfo = (db: Database, appId: string): AppInfo | null => {
	debugSQL(GET_APP_INFO_SQL);
	const result = db.query<AppInfo, { $app_id: string }>(GET_APP_INFO_SQL).get({ $app_id: appId });
	return result ?? null;
}

export const getAllAppInfos = (db: Database): AppInfo[] => {
	debugSQL(GET_ALL_APP_INFOS_SQL);
	return db.query<AppInfo, []>(GET_ALL_APP_INFOS_SQL).all();
}

export const upsertAppInfos = (db: Database, appInfo: AppInfo | AppInfo[]): Changes[] => {
	const runTx = db.transaction((appInfo: AppInfo | AppInfo[]) => {
		const infos = Array.isArray(appInfo) ? appInfo : [appInfo];
		return infos.map((appInfo) => {
			debugSQL(UPSERT_APP_INFO_SQL);
			const _upsertAppInfo = db.prepare(UPSERT_APP_INFO_SQL);
			return _upsertAppInfo.run(toDbParams(appInfo));
		});
	})

	return runTx(appInfo);
}

export function handleSqliteError(err: unknown) {
	if (err instanceof SQLiteError) {
		console.error("SQLiteError:", err);
		if (err.byteOffset) {
			const offset = err.byteOffset;
			const lines = CREATE_TABLE_SQL.split("\n");
			const lineNum = CREATE_TABLE_SQL.slice(0, offset).split("\n").length;
			console.log(`line ${lineNum}: ${lines[lineNum - 1]}`);
		}
	}
}