import { createHash } from 'node:crypto';
import { APP_CONFIG } from '../../../../packages/config/src/app.js';
import { isCopyAuthorized } from '../../../../packages/config/src/security.js';
import { isValidListingPage, MIN_LISTING_PAGES, MAX_LISTING_PAGES } from '../../../../packages/config/src/scan-pages.js';
import { loadSearchKeyword } from '../../../../packages/config/src/keyword-file.js';
import { DURATION_STATUS, evaluateDuration, matchesAnyKeyword, keywordListKey, parseKeywordList } from '../../../../packages/domain/src/index.js';
import { parseAlbumPage, parseNewListing } from '../../../../packages/source-erome/src/index.js';

function mergeListingPosts(pages) {
  const byId = new Map();
  for (const posts of pages) {
    for (const post of posts) {
      const previous = byId.get(post.id);
      if (!previous || post.title.length > previous.title.length) byId.set(post.id, post);
    }
  }
  return [...byId.values()];
}

function getErrorCode(error) {
  const allowed = new Set([
    'rate_limited', 'access_denied', 'redirect_rejected', 'request_timeout',
    'network_error', 'http_error', 'source_post_gone', 'unexpected_content_type', 'response_too_large',
    'empty_response', 'parser_no_posts', 'parser_post_limit_exceeded', 'parser_listing_container_missing',
    'collector_timeout', 'collector_network_error', 'collector_invalid_response',
    'collector_request_failed', 'invalid_payload', 'collector_operation_failed',
    'unknown_operation',
  ]);
  return allowed.has(error?.code) ? error.code : 'scan_error';
}

// Rows in these states belong to the storage/retention pipeline; the scanner
// never changes them, so there is no reason to send them to the API.
const PIPELINE_STATUSES = new Set(['processing', 'error', 'stored', 'clicked', 'delete_pending', 'deleted']);

function evaluateVideo(post, video, keyword) {
  const matched = matchesAnyKeyword({
    title: post.title,
    tags: post.tags,
    keyword,
  });

  if (!matched) return { id: video.id, status: 'ignored' };

  const durationStatus = evaluateDuration(video.duration_ms);
  if (durationStatus === DURATION_STATUS.TOO_LONG) {
    return { id: video.id, status: 'too_long' };
  }
  if (durationStatus !== DURATION_STATUS.ACCEPTED) {
    return { id: video.id, status: 'duration_unknown' };
  }

  // This stage is metadata-only. No source media is fetched or copied.
  return {
    id: video.id,
    status: isCopyAuthorized() ? 'eligible' : 'copy_blocked',
  };
}

export class ScanService {
  #source;
  #repository;
  #keywordFilePath;
  #maxInspections;
  #listingPages;
  #logger;
  #now;

  constructor({
    sourceClient,
    repository,
    keywordFilePath,
    maxInspections = APP_CONFIG.scan.maxPostInspectionsPerRun,
    listingPages = APP_CONFIG.scan.maxListingPages,
    logger = console,
    now = () => new Date(),
  }) {
    if (!sourceClient || typeof sourceClient.fetchNewPage !== 'function' || typeof sourceClient.fetchAlbum !== 'function') {
      throw new TypeError('A public-source client is required.');
    }
    if (!repository) throw new TypeError('A collector repository is required.');
    if (!keywordFilePath) throw new TypeError('The search-keyword.txt path is required.');
    if (!Number.isSafeInteger(maxInspections) || maxInspections < 1 || maxInspections > 160) {
      throw new RangeError('maxInspections must be between 1 and 160.');
    }

    if (!isValidListingPage(listingPages)) {
      throw new RangeError(`listingPages must be between ${MIN_LISTING_PAGES} and ${MAX_LISTING_PAGES}.`);
    }
    this.#listingPages = listingPages;
    this.#source = sourceClient;
    this.#repository = repository;
    this.#keywordFilePath = keywordFilePath;
    this.#maxInspections = maxInspections;
    this.#logger = logger;
    this.#now = now;
  }

  async runOnce() {
    // Read on every run: editing config/search-keyword.txt takes effect on the
    // next scan without a dashboard, database setting, or process restart.
    const keyword = await loadSearchKeyword(this.#keywordFilePath);
    if (!keyword) {
      this.#logger.info?.('[ero-scrap] scan skipped: config/search-keyword.txt is empty.');
      return { status: 'skipped', reason: 'keyword_not_configured', pagesScanned: 0 };
    }

    const startedAt = this.#now().toISOString();
    const scanId = await this.#repository.createScanRun(startedAt);
    const pageResults = [];
    let pagesScanned = 0;
    let inspectionFailures = 0;
    let errorCode = null;

    try {
      // The page count is bounded (1-6) here and again in the source client, so
      // deeper pages cannot be requested accidentally through the collector.
      for (let pageNumber = 1; pageNumber <= this.#listingPages; pageNumber += 1) {
        try {
          const html = await this.#source.fetchNewPage(pageNumber);
          const posts = parseNewListing(html, pageNumber);
          // An existing #albums container with zero cards is a valid empty page.
          // The parser throws only when the expected container is missing.
          pageResults.push(posts);
          pagesScanned += 1;
        } catch (error) {
          errorCode = getErrorCode(error);
          this.#logger.warn?.('[ero-scrap] listing page failed', { page: pageNumber, errorCode, ...(Number.isInteger(error?.status) ? { httpStatus: error.status } : {}) });
          if (pagesScanned === 0) throw error;
          break;
        }
      }

      const listingPosts = mergeListingPosts(pageResults);
      const listingIds = listingPosts.map((post) => post.id);

      // D1's free plan allows only 100,000 row writes per day, and every row costs one write
      // per index too. So the database receives ONLY posts that match the keyword. Which
      // albums were already looked at is remembered in one small row (a single write per scan,
      // and only when something new was checked), keyed by the keyword so changing it re-checks.
      const keywordKey = createHash('sha256').update(keywordListKey(keyword)).digest('hex').slice(0, 16);
      const seen = new Set(await this.#repository.getSeenPosts(keywordKey));
      const pending = listingPosts.filter((post) => !seen.has(post.id)).slice(0, this.#maxInspections);
      const checked = new Set();

      for (const candidate of pending) {
        try {
          const html = await this.#source.fetchAlbum(candidate.canonicalUrl);
          const inspectedAt = this.#now().toISOString();
          const parsed = parseAlbumPage(html, candidate.canonicalUrl, { inspectedAt });
          const matched = matchesAnyKeyword({
            title: parsed.title || candidate.title,
            tags: parsed.tags.map((tag) => tag.name),
            keyword,
          });
          // Albums with only images, or that do not match, are never written to the database.
          if (matched && parsed.videos.length > 0) {
            await this.#repository.upsertListingPosts([candidate], inspectedAt);
            await this.#repository.savePostInspection(parsed, inspectedAt);
          }
          checked.add(candidate.id);
        } catch (error) {
          inspectionFailures += 1;
          this.#logger.warn?.('[ero-scrap] album inspection failed', { postId: candidate.id, errorCode: getErrorCode(error), ...(Number.isInteger(error?.status) ? { httpStatus: error.status } : {}) });
          errorCode ??= getErrorCode(error);
          if (error?.code === 'rate_limited' || error?.code === 'access_denied') break;
        }
      }

      if (checked.size > 0) {
        // Keep only ids still on the scanned pages; everything else can never be requested again.
        const nextSeen = listingIds.filter((id) => seen.has(id) || checked.has(id));
        await this.#repository.saveSeenPosts(keywordKey, nextSeen);
      }
      const inspectionBacklog = listingPosts.filter((post) => !seen.has(post.id) && !checked.has(post.id)).length;

      const snapshots = await this.#repository.getPostSnapshots(listingIds);
      const evaluations = [];
      let matchingPosts = 0;
      let videoCandidates = 0;
      let videosTooLong = 0;
      let videosWithUnknownDuration = 0;
      // Where the accepted videos of matching posts stand right now, so a log
      // line explains why a run queued nothing (see docs/CLOUD_DEPLOYMENT.md).
      const candidateVideos = { newlyQueued: 0, waitingInQueue: 0, stored: 0, removed: 0, failed: 0, other: 0 };

      for (const snapshot of snapshots) {
        const matched = matchesAnyKeyword({
          title: snapshot.title,
          tags: snapshot.tags,
          keyword,
        });
        if (matched) matchingPosts += 1;

        for (const video of snapshot.videos) {
          const evaluation = evaluateVideo(snapshot, video, keyword);
          // Only changed rows travel to the API and reach D1. Without this the
          // whole visible window was rewritten every ten minutes.
          if (video.status !== evaluation.status && !PIPELINE_STATUSES.has(video.status)) {
            evaluations.push(evaluation);
          }
          if (evaluation.status === 'too_long') videosTooLong += 1;
          if (evaluation.status === 'duration_unknown') videosWithUnknownDuration += 1;
          if (matched && (evaluation.status === 'eligible' || evaluation.status === 'copy_blocked')) {
            videoCandidates += 1;
            candidateVideos[describeCandidateState(video.status, evaluation.status)] += 1;
          }
        }
      }

      await this.#repository.updateEvaluations(evaluations, this.#now().toISOString());

      const status = errorCode || inspectionFailures > 0 || inspectionBacklog > 0 || pagesScanned < this.#listingPages
        ? 'partial'
        : 'succeeded';
      const finishedAt = this.#now().toISOString();
      await this.#repository.finishScanRun(scanId, {
        finishedAt,
        status,
        pagesScanned,
        postsSeen: listingPosts.length,
        matchingPosts,
        videoCandidates,
        errorCode,
      });

      this.#logger.info?.('[ero-scrap] metadata scan completed', {
        status,
        // How many comma-separated terms were read (never the words: the repository is public).
        searchTerms: parseKeywordList(keyword).length,
        pagesScanned,
        postsSeen: listingPosts.length,
        candidateVideos,
        postsMatchingKeyword: matchingPosts,
        videosAcceptedByDuration: videoCandidates,
        videosTooLong,
        videosWithUnknownDuration,
        detailInspectionsAttempted: pending.length,
        inspectionFailures,
        inspectionBacklog,
        copyAuthorized: isCopyAuthorized(),
        mediaCopyPerformed: false,
      });

      return {
        scanId,
        status,
        searchTerms: parseKeywordList(keyword).length,
        pagesScanned,
        postsSeen: listingPosts.length,
        candidateVideos,
        matchingPosts,
        videoCandidates,
        videosTooLong,
        videosWithUnknownDuration,
        detailInspectionsAttempted: pending.length,
        inspectionFailures,
        inspectionBacklog,
        errorCode,
        mediaCopyPerformed: false,
      };
    } catch (error) {
      const finishedAt = this.#now().toISOString();
      await this.#repository.finishScanRun(scanId, {
        finishedAt,
        status: 'failed',
        pagesScanned,
        postsSeen: pageResults.flat().length,
        matchingPosts: 0,
        videoCandidates: 0,
        errorCode: getErrorCode(error),
      }).catch(() => {});
      throw error;
    }
  }
}

/**
 * Bucket for an accepted video of a matching post:
 * newlyQueued = first time it becomes eligible (a copy job is created now);
 * waitingInQueue = queued/processing already, or retrying after an error;
 * stored = already in the catalog (stored or opened);
 * removed = was stored and has been deleted/expired;
 * failed = processing failed for good (status 'error').
 */
function describeCandidateState(currentStatus, evaluatedStatus) {
  if (currentStatus === 'stored' || currentStatus === 'clicked') return 'stored';
  if (currentStatus === 'delete_pending' || currentStatus === 'deleted') return 'removed';
  if (currentStatus === 'processing' || (currentStatus === 'eligible' && evaluatedStatus === 'eligible')) return 'waitingInQueue';
  if (currentStatus === 'error') return 'failed';
  if (evaluatedStatus === 'eligible') return 'newlyQueued';
  return 'other';
}
