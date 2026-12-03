import React, { useMemo, useState } from 'react';
import {
  type DigitalProfile,
  type ProfilePart,
  type ProfileSection,
  type ProfileSectionKind
} from '../utils/heuristics/digitalProfile';
import type { StructuredMetadata, BasicFileInfo } from '../types/metadata';
import type { BoundingBox } from '../types/detection';
import type { OCRResult } from '../hooks/useOCR';
import type { ProData } from '../utils/profileBuild';
import { useI18n, useT } from '../i18n';
import { useGeoContext } from '../hooks/useGeoContext';
import { buildProGroups } from '../utils/proTable';
import type { QrCode } from '../utils/qr';
import type { PiiFinding } from '../utils/pii';
import type { ContentCredentialsState } from '../hooks/useContentCredentials';
import { formatDistance } from '../utils/insightsCompact';
import { buildStance } from '../utils/stance';
import { buildTimeProfile } from '../utils/timeProfile';
import { buildDeviceProfile } from '../utils/deviceProfile';
import { SectionHead } from './SectionHead';
import { FactRow } from './story/FactRow';
import { ProTable } from './story/ProTable';
import { LocationDetails } from './story/LocationDetails';
import { StanceFact } from './story/StanceFact';
import { TimeDetails } from './story/TimeDetails';
import { TextDetails } from './story/TextDetails';
import { OriginCard } from './story/OriginCard';
import { FrameChecksCard } from './story/FrameChecksCard';
import { DATE_FAULT_KEYS, PII_KIND_KEYS, QR_KIND_KEYS } from './story/storyKeys';
import { timeHeadline } from './story/timeHeadline';
import { Explainer } from './Explainer';
import { Claim } from './Claim';
import { findAuthorship, type AuthorshipKind } from '../utils/authorship';
import { findWrittenPlace } from '../utils/placeFromMetadata';
import { usePlaceTimezone } from '../hooks/usePlaceTimezone';
import type { JpegSignals } from '../utils/jpegQuant';
import type { FrameStats } from '../hooks/useFrameStats';
import type { MessageKey } from '../i18n';

interface StoryBlockProps {
  fileInfo: BasicFileInfo;
  metadata: StructuredMetadata | null;
  profile: DigitalProfile | null;
  proData: ProData | null;
  /** The profile was attempted for this file and could not be built at all: not «still pending». */
  profileFailed?: boolean;
  detections: BoundingBox[];
  ocrResult: OCRResult | null;
  ocrLoading: boolean;
  ocrError: string | null;
  ocrProgressLabel: string | null;
  credentials: ContentCredentialsState;
  qrCodes: QrCode[];
  pii: PiiFinding[];
  /** JPEG quantization tables and subsampling of the original file; null for other containers. */
  jpeg: JpegSignals | null;
  /** Pixel statistics (flat interface colours), read once per file in App. */
  frame: FrameStats | null;
}

/** The facts in the order they are shown; people are counted in section 01, the origin card follows these. */
const FACT_ORDER: ProfileSectionKind[] = ['location', 'time', 'text', 'plates', 'qr', 'documents'];

/**
 * Where a section's points can be found on the page. Six profile sections render inside one card
 * («На что сделан снимок»), people are counted in section 01 and the hash lives in the raw table;
 * a contributor line naming «Люди на фото» sent readers looking for a card that is not there.
 * `null` means the section's own title is the card's title.
 */
const CONTRIBUTOR_KEYS: Partial<Record<ProfileSectionKind, MessageKey>> = {
  device: 'factOriginTitle',
  serial: 'factOriginTitle',
  origin: 'factOriginTitle',
  editing: 'factOriginTitle',
  ai: 'factOriginTitle',
  content: 'factOriginTitle',
  people: 'leakContribPeople'
};

const MISSING_KEYS: Record<'date' | 'location' | 'device', MessageKey> = {
  date: 'leakMissingDate',
  location: 'leakMissingLocation',
  device: 'leakMissingDevice'
};

const UNDETERMINED_KEYS: Record<ProfilePart, MessageKey> = {
  time: 'factsPartTime',
  origin: 'factsPartOrigin'
};

/**
 * Section 02 — what the photo says about you: one card per fact (where it was taken, when,
 * how, text, plates, QR codes, documents, what it was taken on), each with its data only, and
 * the raw data table behind a plainly named button at the end. Place context is fetched from
 * our own Functions with rounded coordinates only, automatically, with a disclosure under the
 * card. People are shown in section 01 (SceneBlock) together with the picture. The cards live
 * in `./story/`.
 */
const StoryBlockInner: React.FC<StoryBlockProps> = ({
  fileInfo,
  metadata,
  profile,
  proData,
  profileFailed = false,
  detections,
  ocrResult,
  ocrLoading,
  ocrError,
  ocrProgressLabel,
  credentials,
  qrCodes,
  pii,
  jpeg
}) => {
  const t = useT();
  const { lang } = useI18n();
  const geo = useGeoContext(metadata);
  const [rawData, setRawData] = useState(false);

  const remote = Boolean(geo.coords);
  const accuracyLabel = geo.accuracyMeters != null ? formatDistance(geo.accuracyMeters, lang) : null;

  // «How the photo was taken»: derived from GPS, time and camera tags; the place zone and the
  /*
   * The zone of the place, worked out on the device from the coordinates. It used to come only
   * from the weather answer (`timezone=auto`), which made «камера стояла на час впереди места»
   * depend on a network call to a weather endpoint succeeding. The offline lookup answers from
   * the file alone; the weather field stays as the fallback for the points it declines (open
   * water, where it returns an `Etc/GMT` placeholder rather than a place).
   */
  const offlineZone = usePlaceTimezone(metadata?.gps?.lat, metadata?.gps?.lon);
  const placeTimezone = offlineZone ?? (remote ? (geo.weather.data?.timezone ?? null) : null);

  // terrain height come from the lookups when they are allowed and have answered.
  const stance = useMemo(
    () =>
      metadata?.gps
        ? buildStance({
            metadata,
            placeTimezone,
            terrainElevation: remote ? (geo.elevation.data?.elevation ?? null) : null
          })
        : null,
    [metadata, placeTimezone, remote, geo.elevation.data?.elevation]
  );

  // «When the photo was taken»: the camera clock read together with the place zone and the holidays.
  const timeProfile = useMemo(
    () =>
      buildTimeProfile({
        metadata,
        placeTimezone,
        holiday: remote ? geo.holidays.data : null
      }),
    [metadata, placeTimezone, remote, geo.holidays.data]
  );

  // «Device»: maker, marketing name, system, age of the model, camera module, shot counter.
  const deviceProfile = useMemo(
    () =>
      buildDeviceProfile({ metadata, filename: proData?.filename ?? null, resolution: proData?.resolution ?? null }),
    [metadata, proData?.filename, proData?.resolution]
  );

  const proGroups = useMemo(
    () =>
      rawData && profile
        ? buildProGroups(profile, metadata, proData, fileInfo, detections, ocrResult, t, { qrCodes, pii, stance })
        : [],
    [rawData, profile, metadata, proData, fileInfo, detections, ocrResult, t, qrCodes, pii, stance]
  );

  const sectionsByKind = useMemo(() => {
    const map = new Map<ProfileSectionKind, ProfileSection>();
    profile?.sections.forEach((section) => map.set(section.kind, section));
    return map;
  }, [profile]);

  /* ── per-fact details ─────────────────────────────────── */

  const locationDetails = (
    <LocationDetails
      geo={geo}
      metadata={metadata}
      ocrResult={ocrResult}
      platform={proData?.filename.platform}
      remote={remote}
      accuracyLabel={accuracyLabel}
      dayKind={timeProfile?.dayKind}
      hour={timeProfile?.parts.hour}
      heading={stance?.heading?.degrees ?? null}
      fieldOfView={stance?.fovDegrees ?? null}
    />
  );

  /**
   * The cards that carried points, with their weight, so the number is an arithmetic the reader
   * can follow — named after the cards on the page, with the origin card's six sections summed.
   */
  const leakContributors = useMemo(() => {
    if (!profile) return '';
    const totals = new Map<string, number>();
    for (const section of profile.sections) {
      if (section.leakPoints <= 0) continue;
      const key = CONTRIBUTOR_KEYS[section.kind];
      const label = key ? t(key) : section.title;
      totals.set(label, (totals.get(label) ?? 0) + section.leakPoints);
    }
    return Array.from(totals.entries())
      .map(([label, points]) => `${label} (+${points})`)
      .join(', ');
  }, [profile, t]);

  const leakMissing = useMemo(
    () => (profile ? profile.missing.map((fact) => t(MISSING_KEYS[fact])).join(', ') : ''),
    [profile, t]
  );

  /** Parts of the analysis that failed on this file, in words, for the line under the index. */
  const leakUndetermined = useMemo(
    () => (profile ? profile.undetermined.map((part) => t(UNDETERMINED_KEYS[part])).join(', ') : ''),
    [profile, t]
  );
  const originUndetermined = profile ? profile.undetermined.includes('origin') : false;

  const stanceRow = stance ? (
    <StanceFact
      key="stance"
      stance={stance}
      geo={geo}
      metadata={metadata}
      remote={remote}
      accuracyLabel={accuracyLabel}
    />
  ) : null;

  /*
   * A capture date the file cannot actually hold. The card keeps the row — the tag is there, and
   * that it is broken is itself a finding — but shows the raw characters instead of the moment a
   * `Date` would have rolled them into.
   */
  const dateFault = metadata?.dateFault ?? null;
  const dateFaultDetails = dateFault ? (
    <div className="fy-fact-details">
      <dl className="fy-spec fy-spec--tight">
        <dt>{t('dateFaultRawLabel')}</dt>
        <dd className="fy-mono">{dateFault.raw}</dd>
      </dl>
      <Explainer title={t('dateFaultExplainTitle')}>
        <p>{t(DATE_FAULT_KEYS[dateFault.reason])}</p>
        <p>{t('dateFaultWhyHidden')}</p>
      </Explainer>
    </div>
  ) : null;

  const timeDetails = dateFault ? (
    dateFaultDetails
  ) : timeProfile ? (
    <TimeDetails timeProfile={timeProfile} geo={geo} metadata={metadata} remote={remote} />
  ) : null;

  const textDetails = (
    <TextDetails
      ocrResult={ocrResult}
      ocrLoading={ocrLoading}
      ocrError={ocrError}
      ocrProgressLabel={ocrProgressLabel}
    />
  );

  // «QR-коды»: one row per code, the kind and a masked summary; the raw text stays in the raw data.
  const qrDetails =
    qrCodes.length > 0 ? (
      <dl className="fy-spec fy-spec--tight">
        {qrCodes.map((code, index) => (
          <React.Fragment key={`${code.kind}-${index}`}>
            <dt>{t(QR_KIND_KEYS[code.kind])}</dt>
            <dd>
              {code.summary || t('emptyValue')}
              {/* A boarding pass is a PDF417 or an Aztec code, never a QR: say which it was. */}
              {code.format ? <span className="fy-muted">{t('qrFormat', { format: code.format })}</span> : null}
            </dd>
          </React.Fragment>
        ))}
      </dl>
    ) : null;

  // «Документы и контакты»: the kind and a masked sample per finding.
  const documentDetails =
    pii.length > 0 ? (
      <dl className="fy-spec fy-spec--tight">
        {pii.map((finding, index) => (
          <React.Fragment key={`${finding.kind}-${index}`}>
            <dt>{t(PII_KIND_KEYS[finding.kind])}</dt>
            <dd className="fy-mono">{finding.sample}</dd>
          </React.Fragment>
        ))}
      </dl>
    ) : null;

  /* ── author, contacts and a place written in words ────── */

  /**
   * Two facts the file carries that nobody checks, because both survive the advice people are
   * actually given. The author block is written by settings rather than by the camera and has
   * nothing to do with geotags; the written place is what is left of the location after the
   * coordinates are gone. Neither is sent anywhere — the values come out of the groups exifr
   * already parsed, and the place text is deliberately never geocoded.
   */
  const authorship = useMemo(() => findAuthorship(metadata?.groups), [metadata?.groups]);
  const writtenPlace = useMemo(() => findWrittenPlace(metadata?.groups), [metadata?.groups]);

  const AUTHOR_LABELS: Record<AuthorshipKind, 'authorPersonLabel' | 'authorContactLabel' | 'authorRightsLabel'> = {
    person: 'authorPersonLabel',
    contact: 'authorContactLabel',
    rights: 'authorRightsLabel'
  };

  const authorCard = authorship ? (
    <FactRow key="author" title={t('authorTitle')} value={authorship.people.join(', ') || null} sub={null}>
      <dl className="fy-spec fy-spec--tight">
        {authorship.findings.map((finding) => (
          <React.Fragment key={`${finding.tag}-${finding.value}`}>
            <dt>{t(AUTHOR_LABELS[finding.kind])}</dt>
            <dd>
              {finding.value} <span className="fy-mono">{finding.tag}</span>
            </dd>
          </React.Fragment>
        ))}
      </dl>
      <Explainer title={t('authorExplainTitle')}>
        <p>{t('authorExplainBody')}</p>
        <p>{t('authorExplainRisk')}</p>
      </Explainer>
    </FactRow>
  ) : null;

  // Only without coordinates: with GPS the location card already answers the question better.
  const writtenPlaceCard =
    writtenPlace && !metadata?.gps ? (
      <FactRow key="written-place" title={t('writtenPlaceTitle')} value={writtenPlace.line} sub={t('writtenPlaceSub')}>
        <dl className="fy-spec fy-spec--tight">
          <dt>{t('writtenPlaceTagsLabel')}</dt>
          <dd className="fy-mono">{writtenPlace.tags.join(', ')}</dd>
        </dl>
        <Explainer title={t('writtenPlaceExplainTitle')}>
          <p>{t('writtenPlaceExplainBody')}</p>
          <p>{t('writtenPlaceNotGeocoded')}</p>
        </Explainer>
      </FactRow>
    ) : null;

  /* ── fact order ───────────────────────────────────────── */

  const renderFact = (kind: ProfileSectionKind) => {
    const section = sectionsByKind.get(kind);
    if (!section) {
      // Text is worth a row even before the profile knows about it (OCR is still running).
      if (kind === 'text' && (ocrLoading || ocrError)) {
        return (
          <FactRow key={kind} title={t('ocrTitle')} value={null} sub={null}>
            {textDetails}
          </FactRow>
        );
      }
      return null;
    }
    // Device, AI, editing, origin and content are not in FACT_ORDER: they render inside the «Откуда файл» card.
    const details =
      kind === 'location'
        ? locationDetails
        : kind === 'qr'
          ? qrDetails
          : kind === 'documents'
            ? documentDetails
            : kind === 'time'
              ? timeDetails
              : kind === 'text'
                ? textDetails
                : null;
    // Time: age, date, weekday, day kind, time of day and the clock make the headline; the rows place it.
    const shotDate =
      kind === 'time'
        ? dateFault
          ? t('dateFaultHeadline')
          : timeProfile
            ? timeHeadline(timeProfile, lang, t)
            : null
        : null;
    const value = kind === 'location' ? null : (shotDate ?? section.text);
    const sub = kind === 'location' || shotDate ? null : section.subtext;
    return (
      <FactRow key={kind} title={section.title} value={value} sub={sub}>
        {details}
      </FactRow>
    );
  };

  return (
    <section className="v4-section" aria-labelledby="sec-story">
      <SectionHead num="02" title={t('factsTitle')} id="sec-story" />

      {/* Three states, one line: still working, could not be built, or (below) built. */}
      {!profile ? (
        <p className="fy-hint" role="status">
          {t(profileFailed ? 'factsFailed' : 'factsPending')}
        </p>
      ) : null}

      {profile ? (
        <div className="fy-card fy-leak" role="group" aria-labelledby="leak-index-title">
          <div className="fy-leak-head">
            <span id="leak-index-title" className="fy-leak-title">
              {t('leakIndexTitle')}
            </span>
            <Claim kind="inference" />
          </div>
          <p className="fy-leak-value">
            <span className="fy-mono">{t('leakIndexValue', { score: profile.leakScore })}</span>
            <span className="fy-leak-level">{profile.leakLevel.label}</span>
          </p>
          <p className="fy-hint">{profile.leakLevel.description}</p>
          {leakContributors ? (
            <p className="fy-hint">{t('leakIndexContributors', { items: leakContributors })}</p>
          ) : null}
          {leakMissing ? <p className="fy-hint">{t('leakIndexMissing', { items: leakMissing })}</p> : null}
          {leakUndetermined ? <p className="fy-hint">{t('factsPartial', { items: leakUndetermined })}</p> : null}
          <Explainer title={t('leakIndexExplainTitle')}>
            <p>{t('leakIndexExplainBody')}</p>
          </Explainer>
        </div>
      ) : null}

      <div className="fy-facts">
        {FACT_ORDER.map((kind) =>
          kind === 'location' ? [renderFact(kind), writtenPlaceCard, stanceRow] : renderFact(kind)
        )}
        {authorCard}
        {profile ? (
          <OriginCard
            sectionsByKind={sectionsByKind}
            device={deviceProfile}
            fileInfo={fileInfo}
            metadata={metadata}
            proData={proData}
            credentials={credentials}
            stance={stance}
            timeProfile={timeProfile}
            undetermined={originUndetermined}
          />
        ) : null}
        {/* Reads the pixels and the tables itself, so it is there when the profile is not. */}
        {profile || profileFailed ? <FrameChecksCard fileInfo={fileInfo} jpeg={jpeg} /> : null}
      </div>

      {profile ? (
        <div className="fy-raw">
          <button
            type="button"
            className="v4-btn v4-btn--sm"
            aria-expanded={rawData}
            aria-controls="raw-data"
            onClick={() => setRawData((v) => !v)}
          >
            {rawData ? t('rawDataHide') : t('rawDataShow')}
          </button>
          {rawData ? (
            <div id="raw-data" className="fy-card fy-raw-table">
              <ProTable groups={proGroups} showMoreLabel={(count) => t('showMore', { count })} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

export const StoryBlock = React.memo(StoryBlockInner);
StoryBlock.displayName = 'StoryBlock';
