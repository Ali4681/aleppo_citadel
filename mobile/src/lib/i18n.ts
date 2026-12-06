/**
 * Arabic (default, right to left) and English. Both packs have the same keys (the type checks it). Numbers are always
 * Western digits (0–9): every number goes through formatNumber / formatPercent / formatDate, never toLocaleString.
 */
export type Language = 'ar' | 'en';

const en = {
  app: { name: 'Field assessments', org: 'Aleppo Atlas' },
  common: { notNow: 'Not now', openSettings: 'Open settings', dismiss: 'Dismiss', detailsLine: 'Details: {detail}', cancel: 'Cancel', retry: 'Try again', back: 'Back', next: 'Next', done: 'Done', close: 'Close', loading: 'Loading…', save: 'Save', remove: 'Remove', edit: 'Edit', all: 'All', none: 'None', unnamed: 'Unnamed building', notRecorded: 'Not recorded', offline: 'Offline', online: 'Online', km: '{value} km', m: '{value} m', yes: 'Yes', no: 'No', keep: 'Keep', discard: 'Discard' },
  login: {
    expiredTitle: 'Session ended', signingIn: 'Signing in…', serverOnline: 'Reachable', serverOffline: 'Not reachable', 
    title: 'Sign in', subtitle: 'For field engineers of the city asset register.', email: 'Email', password: 'Password', submit: 'Sign in', show: 'Show password', hide: 'Hide password',
    server: 'Server', serverHelp: 'Change it in Settings, or here before signing in.', editServer: 'Change server',
    errors: {
      required: 'Enter your email and password.', emailRequired: 'Enter your email.', passwordRequired: 'Enter your password.', invalid: 'Email or password is incorrect.', locked: 'Too many failed sign-ins. Try again in {minutes} minutes.',
      network: 'Cannot reach the server at {url}. Check the server address and that the phone is on the same network.',
      notAllowed: 'This app is for field engineers. Your account cannot submit damage assessments, so use the web dashboard instead.',
      server: 'The server did not answer correctly. Try again.',
    },
    expired: 'Your session ended. Sign in again; your saved assessments are kept on this phone.',
  },
  tabs: { newHint: 'Choose a building and start a new assessment', home: 'Home', buildings: 'Buildings', assessments: 'My assessments', assessmentsShort: 'Assessments', settings: 'Settings', attention: 'needs attention' },
  home: {
    quickActions: 'Quick actions', nearest: 'Nearest buildings', open3d: '3D map', recent: 'Recent on this phone', seeAll: 'See all', noRecent: 'No assessments yet', noRecentBody: 'Start with the building in front of you.', noAreasTitle: 'No areas yet', syncOffline: 'Offline, saving on this phone', 
    greeting: 'Hello, {name}', areas: 'My areas', noAreas: 'No neighbourhood is assigned to you yet. Ask an administrator to assign your areas.',
    allAreas: 'All neighbourhoods', buildingsCount: '{count} buildings', newAssessment: 'New assessment', newHint: 'Pick a building, take photos, record the damage.',
    drafts: 'Drafts', pending: 'Waiting to sync', submitted: 'Submitted', rejected: 'Needs fixes', syncNow: 'Sync now', lastSync: 'Last sync {time}', neverSynced: 'Not synced yet',
    offlineNote: 'You are offline. Everything you save is kept on this phone and sent when the network returns.',
    greetMorning: 'Good morning, {name}', greetAfternoon: 'Good afternoon, {name}', greetEvening: 'Good evening, {name}',
    pillSynced: 'Synced {time}', pillNever: 'Not synced yet', pillSyncing: 'Syncing…', pillWaiting: '{count} waiting to sync', pillOffline: 'Offline', pillOfflineWaiting: 'Offline · {count} waiting',
    pillFailed: 'Not synced · tap to retry', pillHint: 'Syncs now', accountHint: 'Opens settings',
    startHint: 'Pick a building and start', secondary: 'More ways to start',
    attention: 'Needs your attention', caughtUp: 'All caught up', caughtUpBody: 'Nothing is waiting for you.',
    attnRejected: 'Rejected, to fix', attnRejectedBody: 'Read the reason and resubmit', attnDrafts: 'Drafts not finished', attnDraftsBody: 'Continue where you stopped',
    attnPending: 'Waiting for upload', attnPendingBody: 'Sent when the server can be reached', attnAi: 'New AI results', attnAiBody: 'Analysed after the last sync',
    stats: 'Your work', today: 'Assessed today', week: 'This week', approved: 'Approved', statHint: 'Opens the list',
    areaProgress: '{assessed} of {total} assessed', allAreasShort: 'All areas', areaHint: 'Opens the buildings in this area',
    recentTitle: 'Recent assessments', firstAssessment: 'Start your first assessment',
  },
  buildings: {
    searchLabel: 'Search buildings', clearSearch: 'Clear search', viewLabel: 'View', filters: { all: 'All', unassessed: 'Not assessed', damaged: 'Damaged', severe: 'Severe (50%+)', review: 'Waiting for review' }, pickHintA11y: 'Starts an assessment of this building', openHintA11y: 'Opens the building', 
    title: 'Buildings', search: 'Search by name, ID or address', list: 'List', map: 'Map', nearest: 'Nearest first', byName: 'By name', allAreas: 'All areas',
    empty: 'No buildings in your areas', emptyBody: 'When buildings are assigned to your neighbourhoods they appear here.', noMatch: 'No building matches', noMatchBody: 'Try another name or ID, or clear the filter.', clear: 'Clear filters',
    cached: 'Saved for offline use · {time}', locationOff: 'Location is off, so buildings are sorted by name.', pendingReview: 'Waiting for review', count: '{count} buildings', mapLimit: 'Showing the {count} nearest buildings.', pickTitle: 'Choose a building', pickHint: 'Tap the building you are assessing.', refreshing: 'Updating buildings…', loadFailed: 'Buildings could not be loaded. Check the connection and try again.', neighbourhood: 'Neighbourhood', sort: 'Sort', away: '{distance} away', mapUnavailable: 'The map needs a network connection the first time.', map3d: '3D',
  },
  map3d: {
    title: '3D map', loading: 'Loading the 3D map…', errorTitle: 'The 3D map could not be loaded', errorBody: 'Check that the dashboard is running at {url} and that the phone is on the same network.', sessionEnded: 'Your session ended. Sign in again to use the 3D map.',
    offlineTitle: 'The 3D map needs a connection to the server', offlineBody: 'It is loaded from the dashboard server. Your buildings are still available in the list, saved on this phone.', showList: 'Show the list', notInAreas: 'This building is not in your areas, so it has no record to open here.', notOnMap: 'This building is not on the 3D map.', details: 'Details: {detail}',
  },
  building: {
    notFoundTitle: 'Building not available', pendingOtherTitle: 'Waiting for review', noHistoryBody: 'Assessments of this building appear here.', author: 'By', notes: 'Damage notes', 
    title: 'Building', assess: 'Assess this building', info: 'Details', use: 'Use', district: 'Neighbourhood', address: 'Address', levels: 'Floors', material: 'Material', condition: 'Condition', status: 'Status',
    damage: 'Damage', lastInspection: 'Last inspection', history: 'Assessment history', noHistory: 'No assessments yet.', historyOffline: 'History is shown when online.', by: 'By {name}', you: 'You',
    pendingOther: 'Another assessment of this building is waiting for review. You can save a draft, but it cannot be submitted until that one is reviewed.', notFound: 'This building is not in your areas or no longer exists.', heritage: 'Protected heritage',
    rejectedReason: 'Reason: {reason}', photos: '{count} photos', ai: 'AI: {label}', resume: 'Continue your draft', lastStatus: 'Last assessment', mineDraft: 'Your draft on this phone', id: 'ID', showOnMap: 'Show on map',
  },
  assess: {
    aiHint: 'The model looks at your photos. You decide the damage level.', reviewHint: 'Check everything, then send it for review or keep it as a draft.', captureTitle: 'Take the first photo', captureBody: 'Whole facade first, then the worst damage.', addPhoto: 'Add photo', addPhotoTitle: 'Add a photo', cameraHint: 'Take a new photo now', galleryHint: 'Pick photos already on this phone', photoSaving: 'Saving photo…', removePhotoTitle: 'Remove photo {index}?', removePhotoBody: 'The photo is deleted from this assessment. This cannot be undone.', removePhotoConfirm: 'Remove photo', heatmapHide: 'Hide heatmap', photoResults: 'Result per photo', severeProbabilityShort: 'Probability of severe damage', aiUploading: 'Uploading photos…', aiChecking: 'Checking the server…', aiKeepsGoing: 'Cancel stops waiting. Photos already sent stay on the server.', aiOfflineTitle: 'No connection to the server', aiNoModelTitle: 'AI is not available', aiCancelledTitle: 'Analysis stopped', aiCancelled: 'You can run it again, or continue and record the damage yourself.', aiRunAgain: 'Run analysis again', aiFailedTitle: 'The analysis did not finish', aiNoResultTitle: 'No result', continueWithout: 'Continue without AI', autosaving: 'Saving…', autosaved: 'Saved on this phone', closeFlow: 'Close assessment', keepDraft: 'Keep as draft', discardAssessment: 'Discard assessment', continueEditing: 'Continue editing', notesLabel: 'Notes', notesCount: '{count} of {max} characters', submitting: 'Sending…', savingDraft: 'Saving…', 
    title: 'New assessment', editTitle: 'Edit assessment', steps: { photos: 'Photos', ai: 'AI', damage: 'Damage', review: 'Review' }, stepOf: 'Step {step} of {total}',
    photosTitle: 'Take photos', photosHint: '1 to 6 photos. Show the whole facade and the worst damage.', camera: 'Camera', gallery: 'Gallery', photoCount: '{count} of {max} photos', removePhoto: 'Remove photo {index}',
    cameraDenied: 'Camera access is off. Allow it in the phone settings, or pick photos from the gallery.', galleryDenied: 'Photo access is off. Allow it in the phone settings.', photoFailed: 'The photo could not be saved. Try again.', maxPhotos: 'You can add up to {max} photos.',
    aiTitle: 'AI suggestion', aiWorking: 'Sending photos for analysis… {done} of {total}', aiSuggestion: 'Suggestion', aiSuggestionNote: 'This is a suggestion from the damage model. You decide the final damage level.',
    aiSkippedOffline: 'You are offline, so the photos cannot be analysed now. Continue and save as usual: when the connection returns, the photos are sent, the server analyses them, and the result appears in My assessments.', aiSkippedModel: 'The AI model is not available on the server. Record the damage yourself.',
    aiFailed: 'The AI suggestion failed. Try again, or continue and record the damage yourself; the photos are kept and sent when you save.', aiPerPhoto: 'Photo {index}', confidence: 'Confidence {value}', heatmap: 'Heatmap', aiFrom: 'Average of {count} photos', aiSuggested: 'AI suggestion', aiPreselected: 'Pre-selected from the AI suggestion. Change it if you see otherwise.',
    damageTitle: 'Damage level', percent: 'Damage percentage', decrease: 'Decrease by 5', increase: 'Increase by 5', condition: 'Structural condition', status: 'Building status', notes: 'Notes (optional)', notesPlaceholder: 'What you saw', quickNotes: 'Quick notes',
    reviewTitle: 'Review and send', saveDraft: 'Save draft', submit: 'Submit for review', location: 'Location', locationOk: 'Recorded (within {accuracy} m)', locationWaiting: 'Getting location…', locationOff: 'Not available. The assessment is saved without it.',
    overridden: 'Your level differs from the AI suggestion ({label}).', agrees: 'Matches the AI suggestion.', savedDraft: 'Draft saved on this phone.', savedSubmit: 'Saved. It will be sent for review as soon as possible.',
    leaveTitle: 'Leave the assessment of “{name}”?', leaveBody: 'Keep it as a draft on this phone, or discard it with its photos.', needPhoto: 'Add at least one photo.', needDamage: 'Choose a damage level.', rejectedBecause: 'Rejected because',
    pendingOther: 'Another assessment of this building is waiting for review, so this one will be kept as a draft for now.',
    noteChips: { cracks: 'Wall cracks', roof: 'Roof damage', collapse: 'Partial collapse', fire: 'Fire damage', columns: 'Damaged columns', unsafe: 'Unsafe to enter' },
    severe: 'Severe', notSevere: 'Not severe', severeProbability: 'Severe probability {value}', mostLikely: 'Most likely: {label} ({value})', probabilities: 'Probabilities of the three classes',
    confident: 'Confident', needsJudgement: 'Needs engineer judgement', needsJudgementBody: 'The model is {value} sure, below its {threshold} threshold, so no level is pre-selected. Decide from what you see.',
    suggestionOnly: 'Suggestion only. Your choice is final.', heatmapOn: 'Show heatmap', heatmapNone: 'No heatmap for this model', analysing: 'Analysing photos…', notAnalysed: 'Not analysed yet',
    modelNote: 'Tested accuracy {accuracy}. Most reliable for severe damage; weakest on partial damage.', skipped: 'No AI step', aiNoResult: 'The model gave no result for these photos.',
    building: 'Building', photos: 'Photos', notesNone: 'No notes', resubmit: 'Resubmit for review', cannotSubmit: 'Cannot submit now', creating: 'Preparing…', loadFailed: 'This assessment could not be opened.', needOnline: 'Connect to the network to open this assessment.',
    levelHint: 'Pick a level, then fine-tune with − and +.', agreeShort: 'Matches the AI', overrideShort: 'Differs from the AI',
    aiChipSevere: 'Severe {value}', aiWaiting: 'Waiting for analysis', aiStored: 'Result of the analysis done when the photos synced.',
  },
  estimate: {
    title: 'Estimated repair cost', calculating: 'Calculating the estimate…', point: 'Most likely {value}',
    note: 'Estimate only – confirmed by the cost estimator.', placeholder: 'Unit costs are placeholders until an administrator sets them',
    offline: 'Will be calculated when synced.', waiting: 'Will be calculated when this assessment reaches the server.', failed: 'The estimate could not be calculated now. Your assessment is not affected.',
    noArea: 'No estimate: this building has no footprint to measure.', noDamage: 'No estimate yet: choose a damage level.',
    how: 'How it was calculated', formula: 'Area × floors × damage ratio × unit cost × usage factor × heritage factor', assumed: 'Assumed',
    area: 'Footprint area', sqm: '{value} m²', floors: 'Floors', damageRatio: 'Damage ratio', unitCost: 'Unit cost', perSqm: '{value} per m²', usage: 'Usage factor ({use})', heritage: 'Heritage factor', normal: 'Heritage factor (not protected)',
    floorsLabel: 'Floors (optional)', floorsHelp: 'This building has no floor count on record. Enter it to make the estimate more accurate; otherwise 1 floor is assumed.', floorsInvalid: 'Enter a whole number from 1 to 200.',
  },
  damage: { levels: { none: 'Intact', light: 'Light damage', moderate: 'Moderate damage', heavy: 'Heavy damage', severe: 'Severe damage', destroyed: 'Destroyed' }, unassessed: 'Not assessed', ai: { intact: 'Intact', partial: 'Partial damage', severe: 'Severe damage' } },
  list: {
    queued: 'Queued to send', notSent: 'Not sent yet', needsAttention: 'Needs attention', reviewerReason: 'Reviewer’s reason', opening: 'Opening…', discarded: 'Draft discarded.', 
    title: 'My assessments', tabs: { drafts: 'Drafts', pending: 'Waiting to sync', submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected' },
    empty: { drafts: 'No drafts', pending: 'Nothing waiting to sync', submitted: 'Nothing waiting for review', approved: 'No approved assessments yet', rejected: 'Nothing to fix' },
    emptyBody: { drafts: 'Assessments you save as drafts appear here.', pending: 'Everything you saved has reached the server.', submitted: 'Assessments you submit appear here until a reviewer decides.', approved: 'Approved assessments appear here.', rejected: 'If a reviewer rejects an assessment, it appears here with the reason so you can fix it.' },
    fix: 'Fix', open: 'Open', discardDraft: 'Discard draft', discardTitle: 'Discard the draft for “{name}”?', discardBody: 'The draft and its photos are deleted from this phone and the server.', syncing: 'Sending…', failed: 'Not sent yet: {error}', blocked: 'Needs attention: {error}', willRetry: 'Will retry automatically.', localOnly: 'On this phone only', updated: 'Updated {time}', offlineList: 'Showing what was saved on this phone. Connect to refresh.', photos: '{count} photos', resume: 'Continue', retryNow: 'Retry now', aiTag: 'AI {label}',
    analysedToast: 'Assessment for {name} analysed: {result}', analysedMany: '{count} assessments analysed. Tap to see the results.', analysedOpenHint: 'Opens the assessment', analysedManyHint: 'Opens My assessments', detailsHint: 'Opens the details',
  },
  detail: {
    title: 'Assessment', buildingId: 'Building ID', dates: 'Dates', created: 'Created', submitted: 'Submitted', reviewed: 'Reviewed', inspection: 'Inspection date', reviewer: 'Reviewer', notYet: 'Not yet',
    location: 'GPS location', coordinates: 'Coordinates', accuracy: 'Accuracy', capturedAt: 'Recorded at', noLocation: 'No location was recorded.', withinM: 'within {value} m',
    photos: 'Photos', noPhotos: 'No photos.', photosOffline: 'Photos are shown when the server can be reached.', openPhoto: 'Open photo {index}', photoOf: 'Photo {index} of {total}', prevPhoto: 'Previous photo', nextPhoto: 'Next photo', closePhoto: 'Close photo',
    ai: 'AI result', aiWaitingTitle: 'Waiting for analysis', aiWaitingBody: 'The photos have not reached the server yet. When they sync, the server analyses them and the result appears here.',
    aiNoneTitle: 'No AI result', aiNoneBody: 'The server gave no result for these photos (the model may not have been available).', aiInfoOnly: 'Already sent, so the result is shown for information only.',
    engineer: 'Engineer’s assessment', notes: 'Notes', continueDraft: 'Continue draft', fix: 'Fix and resubmit', cached: 'Showing the copy saved on this phone. Connect to the server to see the latest.',
    notFound: 'This assessment is no longer on this phone or on the server.', localOnly: 'On this phone only',
  },
  settings: {
    changePassword: 'Change password', changePasswordHint: 'Other phones and browsers are signed out',
    preferences: 'Preferences', connection: 'Connection', about: 'About', languageReload: 'The app restarts to apply the language and its direction.', languageArabic: 'Right to left', languageEnglish: 'Left to right', languageSwitchTitle: 'Switch language?', languageSwitchBody: 'The app restarts to apply the new language and text direction. Nothing you saved is lost.', languageSwitchConfirm: 'Switch and restart', serverSheetTitle: 'Server address', webSheetTitle: 'Dashboard address', refreshDataHint: 'Download the latest buildings in your areas', refreshShort: 'Update', aiModel: 'Damage model', aiChecked: 'Checked {time}', aiCheckShort: 'Check', aiVersionLabel: 'Version', aiThresholdLabel: 'Confidence threshold', aiMetricsLabel: 'Test accuracy', diagOk: 'The server is reachable.', diagTesting: 'Testing…', diagRtl: 'Text direction', diagRtlOn: 'Native RTL on', diagRtlOff: 'Native RTL off', diagLayoutRtl: 'layout right to left', diagLayoutLtr: 'layout left to right', versionShort: 'Version {version}', 
    title: 'Settings', language: 'Language', theme: 'Appearance', themes: { system: 'System', light: 'Light', dark: 'Dark' }, server: 'Server address', serverHelp: 'For testing over Wi-Fi, use the computer\'s address, e.g. http://192.168.1.10:8000/api/v1', serverSave: 'Save address', serverReset: 'Use default', serverSaved: 'Server address saved.', serverInvalid: 'Enter an address that starts with http:// or https://',
    ai: 'AI damage model', aiAvailable: 'Available', aiUnavailable: 'Not available (manual mode)', aiVersion: 'Version {version}', aiUnknown: 'Unknown while offline', sync: 'Synchronisation', syncNow: 'Sync now', syncing: 'Syncing…', pending: '{count} waiting to sync', synced: 'Everything is sent', lastSync: 'Last sync {time}',
    account: 'Account', logout: 'Sign out', logoutTitle: 'Sign out of {email}?', logoutPending: '{count} assessments are not sent yet. They stay on this phone and are sent after you sign in again.', logoutBody: 'You can sign in again at any time.', version: 'App version {version}', refreshData: 'Refresh buildings', aiThreshold: 'Confidence threshold {value}', aiMetrics: 'Test results: accuracy {accuracy}, macro F1 {f1}', aiHeatmap: 'Heatmaps', aiCheck: 'Check again', refreshed: 'Buildings updated.', signedInAs: 'Signed in as {name}',
    diagnostics: 'Diagnostics', diagBaseUrl: 'API address', diagCheckUrl: 'Reachability check', diagLastCheck: 'Last check', diagResult: 'Result', diagError: 'Error', diagNever: 'Not checked yet',
    diagReachable: 'Reachable · HTTP {status} · {ms} ms', diagUnreachable: 'No answer · {ms} ms', diagTest: 'Test connection', diagAuth: 'Signed-in request', diagHint: 'A 401 answer is expected here: the check sends no sign-in, so any HTTP answer means the server is reachable.',
    web: 'Dashboard address', webHelp: 'Serves the 3D map. For testing over Wi-Fi, use the computer’s address, e.g. http://192.168.1.10:3000', webSaved: 'Dashboard address saved.', diagWebUrl: 'Dashboard address (3D map)',
  },
  password: {
    updateTitle: 'Update your password', updateIntro: 'Hello {name}. Before you continue, choose a new password. The password policy changed to at least 12 characters, or your account was given a temporary password.',
    changeTitle: 'Change password', changeIntro: 'Choose a new password for {email}.',
    current: 'Current password', new: 'New password', confirm: 'Confirm new password', show: 'Show password', hide: 'Hide password',
    rulesTitle: 'Requirements', ruleLength: 'At least 12 characters', ruleCommon: 'Not a common password', ruleName: 'Does not contain your name or email', ruleDifferent: 'Different from your current password',
    ruleMet: 'met', ruleNotMet: 'not met yet',
    strength: 'Strength: {level}', weak: 'Weak', fair: 'Fair', strong: 'Strong',
    match: 'Passwords match', noMatch: 'Passwords do not match yet',
    submit: 'Update password', submitting: 'Updating…', otherDevices: 'Other phones and browsers signed in to this account will be signed out. This phone stays signed in.',
    signOut: 'Sign out', done: 'Password updated. Other devices were signed out.', doneThisOnly: 'Password updated.', doneSignIn: 'Password updated. Sign in again with your new password.',
    errors: {
      currentWrong: 'The current password is incorrect.', same: 'Choose a new password different from the current one.', tooShort: 'Use at least 12 characters.',
      tooCommon: 'This password is too common. Choose a less predictable one.', hasName: 'Do not use your name or email address in the password.', mismatch: 'The new password and its confirmation do not match.',
      rateLimited: 'Too many attempts. Try again in {seconds} s.', rateLimitedSoon: 'Too many attempts. Wait a minute, then try again.', locked: 'Too many attempts. Try again in {minutes} minutes.',
      network: 'No connection to the server. Your password was not changed.', session: 'Your session ended. Sign in again.', server: 'The password was not changed. Try again.',
    },
  },
  splash: { name: 'Field Assessments', subtitle: 'Aleppo Atlas · building damage survey', skipHint: 'Tap to skip' },
  heatmap: {
    show: 'Show heatmap', hide: 'Hide heatmap', showAll: 'Heatmaps', legend: 'Areas the model relied on', opacity: 'Heatmap opacity', opacityValue: '{value} opacity',
    failed: 'The heatmap could not be loaded.', none: 'No heatmap for these photos',
  },
  permissions: { continue: 'Continue', camera: { title: 'Allow the camera', body: 'The app uses the camera only to photograph the building you are assessing. Photos stay on this phone until you send them.', deniedTitle: 'Camera access is off', deniedBody: 'Turn on camera access in the phone settings to take photos, or pick photos from the gallery.' }, gallery: { title: 'Allow access to photos', body: 'Choose photos of the building that are already on this phone. The app reads only the photos you pick.', deniedTitle: 'Photo access is off', deniedBody: 'Turn on photo access in the phone settings to pick photos.' }, location: { title: 'Allow location', body: 'Your position records where the assessment was made and sorts buildings by distance. It is used only while the app is open.', deniedTitle: 'Location is off', deniedBody: 'Turn on location in the phone settings.' } },
  gate: {
    notBuilding: "This photo doesn't look like a building. Take a photo of the building's facade or the damage.", notBuildingShort: 'Not a building',
    photoLabel: 'Photo {index}', retake: 'Retake', remove: 'Remove', replace: 'Replace photo',
    flaggedOne: "1 photo doesn't look like a building", flaggedMany: "{count} photos don't look like a building", flaggedBody: 'Replace it to send this assessment. It was not added.',
    toast: "A photo for {name} doesn't look like a building. Replace it to send the assessment.", toastMany: "{count} assessments have photos that don't look like a building. Tap to see them.",
    toastHint: 'Opens the assessment', toastManyHint: 'Opens My assessments',
    leftOut: "{count} of your photos don't look like a building and were left out. Retake them or continue without them.",
    noneKept: "None of the photos looks like a building. Take a photo of the building's facade or the damage.",
    submitBlocked: "Replace or remove the photos that don't look like a building before you submit.",
  },
  errors: { loadFailedTitle: 'Could not load', timeout: 'The server took too long to answer. Try again.', request: 'The phone could not send the request. Try again.', unauthorized: 'Your session ended. Sign in again.', forbidden: 'Your account is not allowed to do this.', notFound: 'Not found on the server. It may have been deleted or moved out of your areas.', conflict: 'This conflicts with data already on the server. Refresh and try again.', tooLarge: 'The photo is too large to send.', rateLimited: 'Too many requests. Wait a moment and try again.', refused: 'The server refused the data. Check it and try again.', pending: 'This building already has an assessment waiting for review.', locked: 'This assessment was already sent and can no longer be changed.', photoLimit: 'An assessment can have at most 6 photos.', photoInvalid: 'The photo must be a JPEG, PNG, WebP or HEIC image.', notBuilding: "This photo doesn't look like a building. Take a photo of the building's facade or the damage.", network: 'No connection to the server.', server: 'Something went wrong on the server. Try again.', generic: 'Something went wrong. Try again.', loadFailed: 'Could not load. Pull down to try again.' },
  enum: {
    EXCELLENT: 'Excellent', GOOD: 'Good', FAIR: 'Fair', POOR: 'Poor', CRITICAL: 'Critical', UNKNOWN: 'Unknown', PLANNED: 'Planned', ACTIVE: 'Active', INACTIVE: 'Inactive', UNDER_MAINTENANCE: 'Under maintenance', DAMAGED: 'Damaged', DESTROYED: 'Destroyed', DECOMMISSIONED: 'Decommissioned',
    RESIDENTIAL: 'Residential', COMMERCIAL: 'Commercial', MIXED_USE: 'Mixed use', RELIGIOUS: 'Religious', EDUCATIONAL: 'Educational', HEALTHCARE: 'Healthcare', INDUSTRIAL: 'Industrial', GOVERNMENT: 'Government', CULTURAL: 'Cultural', STORAGE: 'Storage', OTHER: 'Other',
    STONE: 'Stone', LIMESTONE: 'Limestone', BASALT: 'Basalt', BRICK: 'Brick', CONCRETE: 'Concrete', REINFORCED_CONCRETE: 'Reinforced concrete', STEEL: 'Steel', MUD_BRICK: 'Mud brick', MIXED: 'Mixed',
  },
  status: { DRAFT: 'Draft', SUBMITTED: 'Waiting for review', APPROVED: 'Approved', REJECTED: 'Rejected' },
  time: { justNow: 'just now', minutes: '{count} min ago', hours: '{count} h ago', months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] },
};

type Pack = typeof en;
type Widen<T> = T extends string ? string : T extends readonly string[] ? string[] : { [K in keyof T]: Widen<T[K]> };

const ar: Widen<Pack> = {
  app: { name: 'الكشف الميداني', org: 'أطلس حلب' },
  common: { notNow: 'ليس الآن', openSettings: 'فتح الإعدادات', dismiss: 'إخفاء', detailsLine: 'التفاصيل: {detail}', cancel: 'إلغاء', retry: 'إعادة المحاولة', back: 'رجوع', next: 'التالي', done: 'تم', close: 'إغلاق', loading: 'جارٍ التحميل…', save: 'حفظ', remove: 'حذف', edit: 'تعديل', all: 'الكل', none: 'لا شيء', unnamed: 'مبنى بلا اسم', notRecorded: 'غير مسجّل', offline: 'غير متصل', online: 'متصل', km: '{value} كم', m: '{value} م', yes: 'نعم', no: 'لا', keep: 'إبقاء', discard: 'تجاهل' },
  login: {
    expiredTitle: 'انتهت الجلسة', signingIn: 'جارٍ الدخول…', serverOnline: 'متاح', serverOffline: 'غير متاح', 
    title: 'تسجيل الدخول', subtitle: 'لمهندسي الكشف الميداني في سجل أصول المدينة.', email: 'البريد الإلكتروني', password: 'كلمة المرور', submit: 'دخول', show: 'إظهار كلمة المرور', hide: 'إخفاء كلمة المرور',
    server: 'الخادم', serverHelp: 'يمكن تغييره من الإعدادات، أو هنا قبل الدخول.', editServer: 'تغيير الخادم',
    errors: {
      required: 'أدخل البريد الإلكتروني وكلمة المرور.', emailRequired: 'أدخل البريد الإلكتروني.', passwordRequired: 'أدخل كلمة المرور.', invalid: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.', locked: 'محاولات دخول فاشلة كثيرة. حاول بعد {minutes} دقيقة.',
      network: 'تعذّر الوصول إلى الخادم على {url}. تحقّق من عنوان الخادم ومن أن الهاتف على الشبكة نفسها.',
      notAllowed: 'هذا التطبيق لمهندسي الكشف الميداني. حسابك لا يملك صلاحية تقديم كشوفات الأضرار، فاستخدم لوحة التحكم على الويب.',
      server: 'لم يُجب الخادم كما ينبغي. حاول مرة أخرى.',
    },
    expired: 'انتهت الجلسة. سجّل الدخول من جديد؛ الكشوفات المحفوظة باقية على هذا الهاتف.',
  },
  tabs: { newHint: 'اختر مبنى وابدأ كشفًا جديدًا', home: 'الرئيسية', buildings: 'المباني', assessments: 'كشوفاتي', assessmentsShort: 'كشوفاتي', settings: 'الإعدادات', attention: 'يحتاج انتباهك' },
  home: {
    quickActions: 'إجراءات سريعة', nearest: 'أقرب المباني', open3d: 'الخريطة ثلاثية الأبعاد', recent: 'الأحدث على هذا الهاتف', seeAll: 'عرض الكل', noRecent: 'لا كشوفات بعد', noRecentBody: 'ابدأ بالمبنى الذي أمامك.', noAreasTitle: 'لا مناطق بعد', syncOffline: 'غير متصل، يُحفظ على هذا الهاتف', 
    greeting: 'مرحبًا، {name}', areas: 'مناطقي', noAreas: 'لم يُسنَد إليك أي حي بعد. اطلب من المسؤول إسناد مناطقك.',
    allAreas: 'كل الأحياء', buildingsCount: '{count} مبنى', newAssessment: 'كشف جديد', newHint: 'اختر مبنى، والتقط الصور، وسجّل الضرر.',
    drafts: 'المسودات', pending: 'بانتظار المزامنة', submitted: 'المقدّمة', rejected: 'تحتاج تصحيحًا', syncNow: 'مزامنة الآن', lastSync: 'آخر مزامنة {time}', neverSynced: 'لم تتم المزامنة بعد',
    offlineNote: 'أنت غير متصل. كل ما تحفظه يبقى على هذا الهاتف ويُرسل عند عودة الشبكة.',
    greetMorning: 'صباح الخير، {name}', greetAfternoon: 'نهارك سعيد، {name}', greetEvening: 'مساء الخير، {name}',
    pillSynced: 'تمت المزامنة {time}', pillNever: 'لم تتم المزامنة بعد', pillSyncing: 'جارٍ المزامنة…', pillWaiting: '{count} بانتظار المزامنة', pillOffline: 'غير متصل', pillOfflineWaiting: 'غير متصل · {count} بالانتظار',
    pillFailed: 'لم تتم المزامنة · اضغط لإعادة المحاولة', pillHint: 'يزامن الآن', accountHint: 'يفتح الإعدادات',
    startHint: 'اختر مبنى وابدأ', secondary: 'طرق أخرى للبدء',
    attention: 'بحاجة إلى انتباهك', caughtUp: 'لا شيء بانتظارك', caughtUpBody: 'أنجزت كل شيء حتى الآن.',
    attnRejected: 'مرفوضة، تحتاج تصحيحًا', attnRejectedBody: 'اقرأ السبب وأعد التقديم', attnDrafts: 'مسودات غير مكتملة', attnDraftsBody: 'تابع من حيث توقفت',
    attnPending: 'بانتظار الرفع', attnPendingBody: 'تُرسل عند الوصول إلى الخادم', attnAi: 'نتائج ذكاء اصطناعي جديدة', attnAiBody: 'حُلِّلت بعد آخر مزامنة',
    stats: 'عملك', today: 'كُشف اليوم', week: 'هذا الأسبوع', approved: 'المعتمدة', statHint: 'يفتح القائمة',
    areaProgress: '{assessed} من {total} مكشوف', allAreasShort: 'كل المناطق', areaHint: 'يفتح مباني هذه المنطقة',
    recentTitle: 'أحدث الكشوفات', firstAssessment: 'ابدأ كشفك الأول',
  },
  buildings: {
    searchLabel: 'البحث في المباني', clearSearch: 'مسح البحث', viewLabel: 'طريقة العرض', filters: { all: 'الكل', unassessed: 'لم يُقيَّم', damaged: 'متضرر', severe: 'شديد (50%+)', review: 'بانتظار المراجعة' }, pickHintA11y: 'يبدأ كشفًا على هذا المبنى', openHintA11y: 'يفتح المبنى', 
    title: 'المباني', search: 'ابحث بالاسم أو الرقم أو العنوان', list: 'قائمة', map: 'خريطة', nearest: 'الأقرب أولًا', byName: 'حسب الاسم', allAreas: 'كل المناطق',
    empty: 'لا مبانٍ في مناطقك', emptyBody: 'تظهر هنا المباني عند إسنادها إلى أحيائك.', noMatch: 'لا يوجد مبنى مطابق', noMatchBody: 'جرّب اسمًا أو رقمًا آخر، أو امسح التصفية.', clear: 'مسح التصفية',
    cached: 'محفوظة للعمل دون اتصال · {time}', locationOff: 'الموقع غير مفعّل، لذا رُتّبت المباني حسب الاسم.', pendingReview: 'بانتظار المراجعة', count: '{count} مبنى', mapLimit: 'تُعرض أقرب {count} مبنى.', pickTitle: 'اختر مبنى', pickHint: 'اضغط على المبنى الذي تكشف عليه.', refreshing: 'جارٍ تحديث المباني…', loadFailed: 'تعذّر تحميل المباني. تحقّق من الاتصال وحاول مجددًا.', neighbourhood: 'الحي', sort: 'الترتيب', away: 'على بعد {distance}', mapUnavailable: 'تحتاج الخريطة إلى اتصال بالشبكة في المرة الأولى.', map3d: 'ثلاثي الأبعاد',
  },
  map3d: {
    title: 'الخريطة ثلاثية الأبعاد', loading: 'جارٍ تحميل الخريطة ثلاثية الأبعاد…', errorTitle: 'تعذّر تحميل الخريطة ثلاثية الأبعاد', errorBody: 'تأكّد أن لوحة التحكم تعمل على {url} وأن الهاتف على الشبكة نفسها.', sessionEnded: 'انتهت جلستك. سجّل الدخول مجددًا لاستخدام الخريطة ثلاثية الأبعاد.',
    offlineTitle: 'تحتاج الخريطة ثلاثية الأبعاد إلى اتصال بالخادم', offlineBody: 'تُحمَّل من خادم لوحة التحكم. ما زالت مبانيك متاحة في القائمة، محفوظة على هذا الهاتف.', showList: 'عرض القائمة', notInAreas: 'هذا المبنى ليس ضمن مناطقك، فلا يوجد له سجل لفتحه هنا.', notOnMap: 'هذا المبنى غير موجود على الخريطة ثلاثية الأبعاد.', details: 'التفاصيل: {detail}',
  },
  building: {
    notFoundTitle: 'المبنى غير متاح', pendingOtherTitle: 'بانتظار المراجعة', noHistoryBody: 'تظهر هنا كشوفات هذا المبنى.', author: 'بواسطة', notes: 'ملاحظات الضرر', 
    title: 'المبنى', assess: 'كشف هذا المبنى', info: 'التفاصيل', use: 'الاستخدام', district: 'الحي', address: 'العنوان', levels: 'الطوابق', material: 'مادة البناء', condition: 'الحالة الإنشائية', status: 'الوضع',
    damage: 'الضرر', lastInspection: 'آخر كشف', history: 'سجل الكشوفات', noHistory: 'لا كشوفات بعد.', historyOffline: 'يظهر السجل عند الاتصال.', by: 'بواسطة {name}', you: 'أنت',
    pendingOther: 'يوجد كشف آخر لهذا المبنى بانتظار المراجعة. يمكنك حفظ مسودة، لكن لا يمكن تقديمها حتى تتم مراجعة ذلك الكشف.', notFound: 'هذا المبنى ليس ضمن مناطقك أو لم يعد موجودًا.', heritage: 'تراث محمي',
    rejectedReason: 'السبب: {reason}', photos: '{count} صور', ai: 'الذكاء الاصطناعي: {label}', resume: 'متابعة مسودتك', lastStatus: 'آخر كشف', mineDraft: 'مسودتك على هذا الهاتف', id: 'الرقم', showOnMap: 'عرض على الخريطة',
  },
  assess: {
    aiHint: 'يفحص النموذج صورك، وأنت من يحدّد مستوى الضرر.', reviewHint: 'راجع كل شيء، ثم أرسله للمراجعة أو أبقِه مسودة.', captureTitle: 'التقط الصورة الأولى', captureBody: 'الواجهة كاملة أولًا، ثم أشد الأضرار.', addPhoto: 'إضافة صورة', addPhotoTitle: 'إضافة صورة', cameraHint: 'التقط صورة جديدة الآن', galleryHint: 'اختر صورًا موجودة على هذا الهاتف', photoSaving: 'جارٍ حفظ الصورة…', removePhotoTitle: 'حذف الصورة {index}؟', removePhotoBody: 'تُحذف الصورة من هذا الكشف، ولا يمكن التراجع عن ذلك.', removePhotoConfirm: 'حذف الصورة', heatmapHide: 'إخفاء الخريطة الحرارية', photoResults: 'النتيجة لكل صورة', severeProbabilityShort: 'احتمال الضرر الشديد', aiUploading: 'جارٍ رفع الصور…', aiChecking: 'جارٍ التحقق من الخادم…', aiKeepsGoing: 'الإلغاء يوقف الانتظار فقط، والصور المرسلة تبقى على الخادم.', aiOfflineTitle: 'لا اتصال بالخادم', aiNoModelTitle: 'الذكاء الاصطناعي غير متاح', aiCancelledTitle: 'توقف التحليل', aiCancelled: 'يمكنك تشغيله مجددًا، أو المتابعة وتسجيل الضرر بنفسك.', aiRunAgain: 'تشغيل التحليل مجددًا', aiFailedTitle: 'لم يكتمل التحليل', aiNoResultTitle: 'لا توجد نتيجة', continueWithout: 'المتابعة دون الذكاء الاصطناعي', autosaving: 'جارٍ الحفظ…', autosaved: 'محفوظ على هذا الهاتف', closeFlow: 'إغلاق الكشف', keepDraft: 'الإبقاء كمسودة', discardAssessment: 'حذف الكشف', continueEditing: 'متابعة التعديل', notesLabel: 'الملاحظات', notesCount: '{count} من {max} حرف', submitting: 'جارٍ الإرسال…', savingDraft: 'جارٍ الحفظ…', 
    title: 'كشف جديد', editTitle: 'تعديل الكشف', steps: { photos: 'الصور', ai: 'الاقتراح', damage: 'الضرر', review: 'المراجعة' }, stepOf: 'الخطوة {step} من {total}',
    photosTitle: 'التقط الصور', photosHint: 'من 1 إلى 6 صور. أظهر الواجهة كاملة وأشد الأضرار.', camera: 'الكاميرا', gallery: 'المعرض', photoCount: '{count} من {max} صور', removePhoto: 'حذف الصورة {index}',
    cameraDenied: 'الوصول إلى الكاميرا مغلق. اسمح به من إعدادات الهاتف، أو اختر صورًا من المعرض.', galleryDenied: 'الوصول إلى الصور مغلق. اسمح به من إعدادات الهاتف.', photoFailed: 'تعذّر حفظ الصورة. حاول مرة أخرى.', maxPhotos: 'يمكنك إضافة {max} صور كحد أقصى.',
    aiTitle: 'اقتراح الذكاء الاصطناعي', aiWorking: 'جارٍ إرسال الصور للتحليل… {done} من {total}', aiSuggestion: 'اقتراح', aiSuggestionNote: 'هذا اقتراح من نموذج الأضرار. أنت من يقرّر مستوى الضرر النهائي.',
    aiSkippedOffline: 'أنت غير متصل، فلا يمكن تحليل الصور الآن. تابع واحفظ كالمعتاد: عند عودة الاتصال تُرسل الصور ويحلّلها الخادم، وتظهر النتيجة في كشوفاتي.', aiSkippedModel: 'نموذج الذكاء الاصطناعي غير متاح على الخادم. سجّل الضرر بنفسك.',
    aiFailed: 'تعذّر الحصول على اقتراح الذكاء الاصطناعي. أعد المحاولة، أو تابع وسجّل الضرر بنفسك؛ الصور محفوظة وتُرسل عند الحفظ.', aiPerPhoto: 'الصورة {index}', confidence: 'الثقة {value}', heatmap: 'الخريطة الحرارية', aiFrom: 'متوسط {count} صور', aiSuggested: 'اقتراح الذكاء الاصطناعي', aiPreselected: 'اختير مسبقًا من اقتراح الذكاء الاصطناعي. غيّره إن رأيت غير ذلك.',
    damageTitle: 'مستوى الضرر', percent: 'نسبة الضرر', decrease: 'إنقاص 5', increase: 'زيادة 5', condition: 'الحالة الإنشائية', status: 'وضع المبنى', notes: 'ملاحظات (اختياري)', notesPlaceholder: 'ما الذي رأيته', quickNotes: 'ملاحظات سريعة',
    reviewTitle: 'المراجعة والإرسال', saveDraft: 'حفظ كمسودة', submit: 'تقديم للمراجعة', location: 'الموقع', locationOk: 'مسجّل (بدقة {accuracy} م)', locationWaiting: 'جارٍ تحديد الموقع…', locationOff: 'غير متاح. يُحفظ الكشف من دونه.',
    overridden: 'مستواك يختلف عن اقتراح الذكاء الاصطناعي ({label}).', agrees: 'يطابق اقتراح الذكاء الاصطناعي.', savedDraft: 'حُفظت المسودة على هذا الهاتف.', savedSubmit: 'حُفظ الكشف وسيُرسل للمراجعة في أقرب وقت.',
    leaveTitle: 'مغادرة كشف «{name}»؟', leaveBody: 'أبقِه مسودة على هذا الهاتف، أو احذفه مع صوره.', needPhoto: 'أضف صورة واحدة على الأقل.', needDamage: 'اختر مستوى الضرر.', rejectedBecause: 'سبب الرفض',
    pendingOther: 'يوجد كشف آخر لهذا المبنى بانتظار المراجعة، لذا سيبقى هذا الكشف مسودة حاليًا.',
    noteChips: { cracks: 'تشققات في الجدران', roof: 'ضرر في السقف', collapse: 'انهيار جزئي', fire: 'أضرار حريق', columns: 'أعمدة متضررة', unsafe: 'غير آمن للدخول' },
    severe: 'ضرر شديد', notSevere: 'ليس شديدًا', severeProbability: 'احتمال الضرر الشديد {value}', mostLikely: 'الأرجح: {label} ({value})', probabilities: 'احتمالات الفئات الثلاث',
    confident: 'واثق', needsJudgement: 'يحتاج إلى تقدير المهندس', needsJudgementBody: 'ثقة النموذج {value}، أقل من عتبته {threshold}، لذا لم يُختر أي مستوى مسبقًا. قرّر بحسب ما تراه.',
    suggestionOnly: 'اقتراح فقط. قرارك هو النهائي.', heatmapOn: 'إظهار الخريطة الحرارية', heatmapNone: 'لا خريطة حرارية لهذا النموذج', analysing: 'جارٍ تحليل الصور…', notAnalysed: 'لم تُحلَّل بعد',
    modelNote: 'الدقة في الاختبار {accuracy}. أكثر موثوقية في الضرر الشديد وأضعف في الضرر الجزئي.', skipped: 'دون خطوة الذكاء الاصطناعي', aiNoResult: 'لم يُعطِ النموذج نتيجة لهذه الصور.',
    building: 'المبنى', photos: 'الصور', notesNone: 'لا ملاحظات', resubmit: 'إعادة التقديم للمراجعة', cannotSubmit: 'لا يمكن التقديم الآن', creating: 'جارٍ التحضير…', loadFailed: 'تعذّر فتح هذا الكشف.', needOnline: 'اتصل بالشبكة لفتح هذا الكشف.',
    levelHint: 'اختر المستوى ثم اضبطه بـ − و +.', agreeShort: 'يطابق الذكاء الاصطناعي', overrideShort: 'يختلف عن الذكاء الاصطناعي',
    aiChipSevere: 'ضرر شديد {value}', aiWaiting: 'بانتظار التحليل', aiStored: 'نتيجة التحليل الذي جرى عند مزامنة الصور.',
  },
  estimate: {
    title: 'التكلفة التقديرية للإصلاح', calculating: 'جارٍ حساب التقدير…', point: 'القيمة الأرجح {value}',
    note: 'تقدير فقط – يعتمده مقدّر التكاليف.', placeholder: 'تكاليف الوحدة قيم مؤقتة حتى يضبطها المسؤول',
    offline: 'سيُحسب عند المزامنة.', waiting: 'سيُحسب عندما يصل هذا الكشف إلى الخادم.', failed: 'تعذّر حساب التقدير الآن. لا يتأثر كشفك بذلك.',
    noArea: 'لا تقدير: لا توجد لهذا المبنى مساحة طابقية يمكن قياسها.', noDamage: 'لا تقدير بعد: اختر مستوى الضرر.',
    how: 'كيف حُسب التقدير', formula: 'المساحة × الطوابق × نسبة الضرر × تكلفة المتر × معامل الاستخدام × معامل التراث', assumed: 'مفترض',
    area: 'مساحة المسقط', sqm: '{value} م²', floors: 'عدد الطوابق', damageRatio: 'نسبة الضرر', unitCost: 'تكلفة الوحدة', perSqm: '{value} للمتر المربع', usage: 'معامل الاستخدام ({use})', heritage: 'معامل التراث', normal: 'معامل التراث (غير محمي)',
    floorsLabel: 'عدد الطوابق (اختياري)', floorsHelp: 'لا يوجد عدد طوابق مسجّل لهذا المبنى. أدخله ليكون التقدير أدق؛ وإلا يُفترض طابق واحد.', floorsInvalid: 'أدخل عددًا صحيحًا من 1 إلى 200.',
  },
  damage: { levels: { none: 'سليم', light: 'ضرر طفيف', moderate: 'ضرر متوسط', heavy: 'ضرر كبير', severe: 'ضرر شديد', destroyed: 'مدمّر كليًا' }, unassessed: 'لم يُقيَّم', ai: { intact: 'سليم', partial: 'ضرر جزئي', severe: 'ضرر شديد' } },
  list: {
    queued: 'في قائمة الإرسال', notSent: 'لم يُرسل بعد', needsAttention: 'يحتاج إلى انتباه', reviewerReason: 'سبب المراجع', opening: 'جارٍ الفتح…', discarded: 'حُذفت المسودة.', 
    title: 'كشوفاتي', tabs: { drafts: 'المسودات', pending: 'بانتظار المزامنة', submitted: 'المقدّمة', approved: 'المعتمدة', rejected: 'المرفوضة' },
    empty: { drafts: 'لا مسودات', pending: 'لا شيء بانتظار المزامنة', submitted: 'لا شيء بانتظار المراجعة', approved: 'لا كشوفات معتمدة بعد', rejected: 'لا شيء يحتاج تصحيحًا' },
    emptyBody: { drafts: 'تظهر هنا الكشوفات التي تحفظها كمسودات.', pending: 'وصل كل ما حفظته إلى الخادم.', submitted: 'تظهر هنا الكشوفات المقدّمة حتى يقرّر المراجع.', approved: 'تظهر هنا الكشوفات المعتمدة.', rejected: 'إذا رفض المراجع كشفًا يظهر هنا مع السبب لتصحيحه.' },
    fix: 'تصحيح', open: 'فتح', discardDraft: 'حذف المسودة', discardTitle: 'حذف مسودة «{name}»؟', discardBody: 'تُحذف المسودة وصورها من هذا الهاتف ومن الخادم.', syncing: 'جارٍ الإرسال…', failed: 'لم يُرسل بعد: {error}', blocked: 'يحتاج إلى انتباه: {error}', willRetry: 'ستُعاد المحاولة تلقائيًا.', localOnly: 'على هذا الهاتف فقط', updated: 'حُدّث {time}', offlineList: 'تُعرض البيانات المحفوظة على الهاتف. اتصل للتحديث.', photos: '{count} صور', resume: 'متابعة', retryNow: 'أعد المحاولة الآن', aiTag: 'الذكاء الاصطناعي: {label}',
    analysedToast: 'تم تحليل كشف «{name}»: {result}', analysedMany: 'تم تحليل {count} كشوفات. اضغط لرؤية النتائج.', analysedOpenHint: 'يفتح الكشف', analysedManyHint: 'يفتح كشوفاتي', detailsHint: 'يفتح التفاصيل',
  },
  detail: {
    title: 'الكشف', buildingId: 'رقم المبنى', dates: 'التواريخ', created: 'أُنشئ', submitted: 'قُدّم', reviewed: 'رُوجع', inspection: 'تاريخ الكشف', reviewer: 'المراجع', notYet: 'ليس بعد',
    location: 'موقع GPS', coordinates: 'الإحداثيات', accuracy: 'الدقة', capturedAt: 'وقت التسجيل', noLocation: 'لم يُسجَّل موقع.', withinM: 'ضمن {value} م',
    photos: 'الصور', noPhotos: 'لا صور.', photosOffline: 'تظهر الصور عند الاتصال بالخادم.', openPhoto: 'فتح الصورة {index}', photoOf: 'الصورة {index} من {total}', prevPhoto: 'الصورة السابقة', nextPhoto: 'الصورة التالية', closePhoto: 'إغلاق الصورة',
    ai: 'نتيجة الذكاء الاصطناعي', aiWaitingTitle: 'بانتظار التحليل', aiWaitingBody: 'لم تصل الصور إلى الخادم بعد. عند مزامنتها يحلّلها الخادم وتظهر النتيجة هنا.',
    aiNoneTitle: 'لا توجد نتيجة', aiNoneBody: 'لم يُعطِ الخادم نتيجة لهذه الصور (ربما لم يكن النموذج متاحًا).', aiInfoOnly: 'أُرسل الكشف، فتُعرض النتيجة للاطلاع فقط.',
    engineer: 'تقييم المهندس', notes: 'الملاحظات', continueDraft: 'متابعة المسودة', fix: 'تصحيح وإعادة التقديم', cached: 'تُعرض النسخة المحفوظة على هذا الهاتف. اتصل بالخادم لرؤية الأحدث.',
    notFound: 'لم يعد هذا الكشف موجودًا على هذا الهاتف أو على الخادم.', localOnly: 'على هذا الهاتف فقط',
  },
  settings: {
    changePassword: 'تغيير كلمة المرور', changePasswordHint: 'تُسجَّل الأجهزة والمتصفحات الأخرى خروجًا',
    preferences: 'التفضيلات', connection: 'الاتصال', about: 'حول التطبيق', languageReload: 'يُعاد تشغيل التطبيق لتطبيق اللغة واتجاهها.', languageArabic: 'من اليمين إلى اليسار', languageEnglish: 'من اليسار إلى اليمين', languageSwitchTitle: 'تغيير اللغة؟', languageSwitchBody: 'يُعاد تشغيل التطبيق لتطبيق اللغة الجديدة واتجاه النص. لا يضيع شيء مما حفظته.', languageSwitchConfirm: 'التغيير وإعادة التشغيل', serverSheetTitle: 'عنوان الخادم', webSheetTitle: 'عنوان لوحة التحكم', refreshDataHint: 'تنزيل أحدث بيانات المباني في مناطقك', refreshShort: 'تحديث', aiModel: 'نموذج الأضرار', aiChecked: 'فُحص {time}', aiCheckShort: 'فحص', aiVersionLabel: 'الإصدار', aiThresholdLabel: 'عتبة الثقة', aiMetricsLabel: 'دقة الاختبار', diagOk: 'الخادم متاح.', diagTesting: 'جارٍ الاختبار…', diagRtl: 'اتجاه النص', diagRtlOn: 'الاتجاه الأصلي من اليمين مفعّل', diagRtlOff: 'الاتجاه الأصلي من اليمين غير مفعّل', diagLayoutRtl: 'التخطيط من اليمين إلى اليسار', diagLayoutLtr: 'التخطيط من اليسار إلى اليمين', versionShort: 'الإصدار {version}', 
    title: 'الإعدادات', language: 'اللغة', theme: 'المظهر', themes: { system: 'حسب النظام', light: 'فاتح', dark: 'داكن' }, server: 'عنوان الخادم', serverHelp: 'للتجربة عبر الشبكة المحلية استخدم عنوان الحاسوب، مثل http://192.168.1.10:8000/api/v1', serverSave: 'حفظ العنوان', serverReset: 'العنوان الافتراضي', serverSaved: 'حُفظ عنوان الخادم.', serverInvalid: 'أدخل عنوانًا يبدأ بـ http:// أو https://',
    ai: 'نموذج الأضرار بالذكاء الاصطناعي', aiAvailable: 'متاح', aiUnavailable: 'غير متاح (الوضع اليدوي)', aiVersion: 'الإصدار {version}', aiUnknown: 'غير معروف دون اتصال', sync: 'المزامنة', syncNow: 'مزامنة الآن', syncing: 'جارٍ المزامنة…', pending: '{count} بانتظار المزامنة', synced: 'أُرسل كل شيء', lastSync: 'آخر مزامنة {time}',
    account: 'الحساب', logout: 'تسجيل الخروج', logoutTitle: 'تسجيل الخروج من {email}؟', logoutPending: '{count} كشوفات لم تُرسل بعد. تبقى على هذا الهاتف وتُرسل بعد تسجيل دخولك مجددًا.', logoutBody: 'يمكنك الدخول مجددًا في أي وقت.', version: 'إصدار التطبيق {version}', refreshData: 'تحديث المباني', aiThreshold: 'عتبة الثقة {value}', aiMetrics: 'نتائج الاختبار: الدقة {accuracy}، ومتوسط F1 {f1}', aiHeatmap: 'الخرائط الحرارية', aiCheck: 'تحقّق مجددًا', refreshed: 'حُدّثت المباني.', signedInAs: 'مسجّل باسم {name}',
    diagnostics: 'التشخيص', diagBaseUrl: 'عنوان الواجهة البرمجية', diagCheckUrl: 'رابط فحص الاتصال', diagLastCheck: 'آخر فحص', diagResult: 'النتيجة', diagError: 'الخطأ', diagNever: 'لم يُفحص بعد',
    diagReachable: 'متصل · HTTP {status} · {ms} م.ث', diagUnreachable: 'لا رد · {ms} م.ث', diagTest: 'اختبار الاتصال', diagAuth: 'طلب مع تسجيل الدخول', diagHint: 'الرد 401 متوقَّع هنا: الفحص لا يرسل بيانات الدخول، فأي رد HTTP يعني أن الخادم متاح.',
    web: 'عنوان لوحة التحكم', webHelp: 'تُقدّم الخريطة ثلاثية الأبعاد. للتجربة عبر الشبكة المحلية استخدم عنوان الحاسوب، مثل http://192.168.1.10:3000', webSaved: 'حُفظ عنوان لوحة التحكم.', diagWebUrl: 'عنوان لوحة التحكم (الخريطة ثلاثية الأبعاد)',
  },
  password: {
    updateTitle: 'حدّث كلمة المرور', updateIntro: 'مرحبًا {name}. اختر كلمة مرور جديدة قبل المتابعة: صارت السياسة تطلب 12 حرفًا على الأقل، أو أُعطي حسابك كلمة مرور مؤقتة.',
    changeTitle: 'تغيير كلمة المرور', changeIntro: 'اختر كلمة مرور جديدة للحساب {email}.',
    current: 'كلمة المرور الحالية', new: 'كلمة المرور الجديدة', confirm: 'تأكيد كلمة المرور الجديدة', show: 'إظهار كلمة المرور', hide: 'إخفاء كلمة المرور',
    rulesTitle: 'الشروط', ruleLength: '12 حرفًا على الأقل', ruleCommon: 'ليست كلمة مرور شائعة', ruleName: 'لا تحتوي اسمك أو بريدك الإلكتروني', ruleDifferent: 'مختلفة عن كلمة المرور الحالية',
    ruleMet: 'متحقق', ruleNotMet: 'غير متحقق بعد',
    strength: 'القوة: {level}', weak: 'ضعيفة', fair: 'مقبولة', strong: 'قوية',
    match: 'كلمتا المرور متطابقتان', noMatch: 'كلمتا المرور غير متطابقتين بعد',
    submit: 'تحديث كلمة المرور', submitting: 'جارٍ التحديث…', otherDevices: 'ستُسجَّل الهواتف والمتصفحات الأخرى المسجّلة بهذا الحساب خروجًا. يبقى هذا الهاتف مسجّلًا.',
    signOut: 'تسجيل الخروج', done: 'حُدّثت كلمة المرور. سُجّل خروج الأجهزة الأخرى.', doneThisOnly: 'حُدّثت كلمة المرور.', doneSignIn: 'حُدّثت كلمة المرور. سجّل الدخول مجددًا بكلمة المرور الجديدة.',
    errors: {
      currentWrong: 'كلمة المرور الحالية غير صحيحة.', same: 'اختر كلمة مرور جديدة مختلفة عن الحالية.', tooShort: 'استخدم 12 حرفًا على الأقل.',
      tooCommon: 'كلمة المرور هذه شائعة جدًا. اختر كلمة يصعب توقعها.', hasName: 'لا تستخدم اسمك أو بريدك الإلكتروني في كلمة المرور.', mismatch: 'كلمة المرور الجديدة وتأكيدها غير متطابقين.',
      rateLimited: 'محاولات كثيرة. حاول مجددًا بعد {seconds} ثانية.', rateLimitedSoon: 'محاولات كثيرة. انتظر دقيقة ثم حاول مجددًا.', locked: 'محاولات كثيرة. حاول مجددًا بعد {minutes} دقيقة.',
      network: 'لا يوجد اتصال بالخادم. لم تتغير كلمة المرور.', session: 'انتهت جلستك. سجّل الدخول مجددًا.', server: 'لم تتغير كلمة المرور. حاول مرة أخرى.',
    },
  },
  splash: { name: 'التقييم الميداني', subtitle: 'أطلس حلب · مسح أضرار المباني', skipHint: 'اضغط للتخطي' },
  heatmap: {
    show: 'إظهار الخريطة الحرارية', hide: 'إخفاء الخريطة الحرارية', showAll: 'الخرائط الحرارية', legend: 'المناطق التي اعتمد عليها النموذج', opacity: 'شفافية الخريطة الحرارية', opacityValue: 'العتامة {value}',
    failed: 'تعذّر تحميل الخريطة الحرارية.', none: 'لا خرائط حرارية لهذه الصور',
  },
  permissions: { continue: 'متابعة', camera: { title: 'السماح بالكاميرا', body: 'يستخدم التطبيق الكاميرا فقط لتصوير المبنى الذي تكشف عليه. تبقى الصور على هذا الهاتف حتى ترسلها.', deniedTitle: 'الوصول إلى الكاميرا مغلق', deniedBody: 'فعّل الوصول إلى الكاميرا من إعدادات الهاتف لالتقاط الصور، أو اختر صورًا من المعرض.' }, gallery: { title: 'السماح بالوصول إلى الصور', body: 'اختر صورًا للمبنى موجودة على هذا الهاتف. يقرأ التطبيق الصور التي تختارها فقط.', deniedTitle: 'الوصول إلى الصور مغلق', deniedBody: 'فعّل الوصول إلى الصور من إعدادات الهاتف لاختيار الصور.' }, location: { title: 'السماح بالموقع', body: 'يسجّل موقعك مكان إجراء الكشف ويرتّب المباني حسب المسافة. يُستخدم فقط أثناء فتح التطبيق.', deniedTitle: 'الموقع مغلق', deniedBody: 'فعّل الموقع من إعدادات الهاتف.' } },
  gate: {
    notBuilding: 'الصورة لا تبدو لمبنى. صوّر واجهة المبنى أو الضرر.', notBuildingShort: 'ليست لمبنى',
    photoLabel: 'الصورة {index}', retake: 'إعادة التصوير', remove: 'حذف', replace: 'استبدال الصورة',
    flaggedOne: 'صورة واحدة لا تبدو لمبنى', flaggedMany: '{count} صور لا تبدو لمبنى', flaggedBody: 'استبدلها لإرسال هذا الكشف. لم تُضَف إليه.',
    toast: 'صورة في كشف «{name}» لا تبدو لمبنى. استبدلها لإرسال الكشف.', toastMany: 'في {count} كشوفات صور لا تبدو لمبنى. اضغط لرؤيتها.',
    toastHint: 'يفتح الكشف', toastManyHint: 'يفتح كشوفاتي',
    leftOut: 'استُبعدت {count} من صورك لأنها لا تبدو لمبنى. أعد تصويرها أو تابع من دونها.',
    noneKept: 'لا تبدو أي صورة لمبنى. صوّر واجهة المبنى أو الضرر.',
    submitBlocked: 'استبدل الصور التي لا تبدو لمبنى أو احذفها قبل الإرسال.',
  },
  errors: { loadFailedTitle: 'تعذّر التحميل', timeout: 'تأخّر الخادم في الرد. حاول مرة أخرى.', request: 'تعذّر على الهاتف إرسال الطلب. حاول مرة أخرى.', unauthorized: 'انتهت جلستك. سجّل الدخول مجددًا.', forbidden: 'حسابك لا يملك صلاحية هذا الإجراء.', notFound: 'غير موجود على الخادم. ربما حُذف أو لم يعد ضمن مناطقك.', conflict: 'يتعارض هذا مع بيانات موجودة على الخادم. حدّث البيانات وحاول مجددًا.', tooLarge: 'الصورة أكبر من أن تُرسل.', rateLimited: 'طلبات كثيرة. انتظر قليلًا ثم حاول مجددًا.', refused: 'رفض الخادم البيانات. تحقّق منها وحاول مجددًا.', pending: 'لهذا المبنى كشف آخر بانتظار المراجعة.', locked: 'أُرسل هذا الكشف ولم يعد ممكنًا تعديله.', photoLimit: 'للكشف 6 صور كحد أقصى.', photoInvalid: 'يجب أن تكون الصورة بصيغة JPEG أو PNG أو WebP أو HEIC.', notBuilding: 'الصورة لا تبدو لمبنى. صوّر واجهة المبنى أو الضرر.', network: 'لا يوجد اتصال بالخادم.', server: 'حدث خطأ في الخادم. حاول مرة أخرى.', generic: 'حدث خطأ. حاول مرة أخرى.', loadFailed: 'تعذّر التحميل. اسحب للأسفل لإعادة المحاولة.' },
  enum: {
    EXCELLENT: 'ممتاز', GOOD: 'جيد', FAIR: 'مقبول', POOR: 'سيئ', CRITICAL: 'حرج', UNKNOWN: 'غير معروف', PLANNED: 'مخطط', ACTIVE: 'يعمل', INACTIVE: 'متوقف', UNDER_MAINTENANCE: 'قيد الصيانة', DAMAGED: 'متضرر', DESTROYED: 'مدمّر', DECOMMISSIONED: 'خارج الخدمة',
    RESIDENTIAL: 'سكني', COMMERCIAL: 'تجاري', MIXED_USE: 'متعدد الاستخدام', RELIGIOUS: 'ديني', EDUCATIONAL: 'تعليمي', HEALTHCARE: 'صحي', INDUSTRIAL: 'صناعي', GOVERNMENT: 'حكومي', CULTURAL: 'ثقافي', STORAGE: 'مستودع', OTHER: 'أخرى',
    STONE: 'حجر', LIMESTONE: 'حجر كلسي', BASALT: 'بازلت', BRICK: 'آجر', CONCRETE: 'خرسانة', REINFORCED_CONCRETE: 'خرسانة مسلحة', STEEL: 'فولاذ', MUD_BRICK: 'لبن', MIXED: 'مختلط',
  },
  status: { DRAFT: 'مسودة', SUBMITTED: 'بانتظار المراجعة', APPROVED: 'معتمد', REJECTED: 'مرفوض' },
  time: { justNow: 'الآن', minutes: 'قبل {count} د', hours: 'قبل {count} س', months: ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'], weekdays: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] },
};

const packs: Record<Language, Widen<Pack>> = { en, ar };

/** Dotted keys of the pack that lead to a string. */
type Leaves<T, P extends string = ''> = { [K in keyof T & string]: T[K] extends string ? `${P}${K}` : T[K] extends readonly string[] ? never : Leaves<T[K], `${P}${K}.`> }[keyof T & string];
export type MessageKey = Leaves<Pack>;
export type Params = Record<string, string | number>;

const ARABIC_INDIC = /[٠-٩۰-۹]/g;
/** ٣٤ / ۳۴ → 34 (typed input, data from elsewhere). */
export const toLatinDigits = (text: string) => text.replace(ARABIC_INDIC, (digit) => String((digit.charCodeAt(0) & 0xf) % 10));

export function translate(language: Language, key: MessageKey, params?: Params): string {
  let node: unknown = packs[language];
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  let text = typeof node === 'string' ? node : key;
  if (params) for (const [name, value] of Object.entries(params)) text = text.split(`{${name}}`).join(typeof value === 'number' ? formatNumber(value) : value);
  return toLatinDigits(text);
}

export const months = (language: Language) => packs[language].time.months;

/** Western digits, grouped by thousands with a comma, in both languages. */
export function formatNumber(value: number, fractionDigits = 0): string {
  if (!Number.isFinite(value)) return '—';
  const fixed = Math.abs(value).toFixed(fractionDigits);
  const [whole, fraction] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value < 0 ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}

export const formatPercent = (value: number) => `${formatNumber(Math.round(value))}%`;

export function formatDistance(meters: number, language: Language) {
  return meters < 1000 ? translate(language, 'common.m', { value: formatNumber(Math.round(meters / 10) * 10) }) : translate(language, 'common.km', { value: formatNumber(meters / 1000, meters < 10_000 ? 1 : 0) });
}

/** 5 Dec 2026 (Western digits, month name in the language). */
export function formatDate(value: string | number | Date | null | undefined, language: Language) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getDate()} ${months(language)[date.getMonth()]} ${date.getFullYear()}`;
}

/** Saturday, 5 Dec 2026 / السبت، 5 كانون الأول 2026 (Gregorian, Western digits). */
export function formatLongDate(value: string | number | Date, language: Language) {
  const day = formatDate(value, language);
  if (!day) return '';
  return `${packs[language].time.weekdays[new Date(value).getDay()]}${language === 'ar' ? '،' : ','} ${day}`;
}

/** A value in its own Unicode isolate (FSI … PDI), so digits never reorder the sentence around them (RN has no <bdi>). */
export const isolate = (text: string | number) => `⁨${typeof text === 'number' ? formatNumber(text) : text}⁩`;

export function formatDateTime(value: string | number | Date | null | undefined, language: Language) {
  const day = formatDate(value, language);
  if (!day) return '';
  const date = new Date(value!);
  return `${day} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** "just now", "5 min ago", "3 h ago", or the date. */
export function formatRelative(value: string | number | Date | null | undefined, language: Language, now = Date.now()) {
  if (value == null) return '';
  const diff = Math.max(0, now - new Date(value).getTime());
  if (diff < 60_000) return translate(language, 'time.justNow');
  if (diff < 3_600_000) return translate(language, 'time.minutes', { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return translate(language, 'time.hours', { count: Math.floor(diff / 3_600_000) });
  return formatDate(value, language);
}

/** Today as YYYY-MM-DD in the device's time zone. */
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
