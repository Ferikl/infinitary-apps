# Live voice: a call with the first mate

A call is a spoken conversation with the first mate, like a phone call.
A hosted live voice model the person picked hears them and speaks, and the first mate's own turn does anything the app or the crew must do.
To the person the voice is the first mate: it speaks in the first person and never names a hand-off.
Dictation (`docs/architecture.md` §8) is unchanged and stays on this computer; a call is the one place speech leaves it, and only on the person's own provider account.

The call's look is not built here; it sits on `useCallStore` (`src/renderer/src/call/callController.ts`), which any control reads.
Nothing in the window starts a call yet: no key, no command and no control calls `startCall` until the call's look adds them, so a call never runs without something on screen saying so.

## Settings

Settings → Intelligence → Models ends with **Live voice** (`src/renderer/src/settings/LiveVoiceGroup.tsx`), beside Decisions.
It lists every live voice model this computer's sign-ins reach (`LiveVoiceModels.models`, `src/core/call/liveVoiceModels.ts`):

- **Grok Voice** (`grok-voice-latest`), while a Grok subscription sign-in is on and not known to be signed out. xAI's model list leaves it out, so the app lists it for every such sign-in.
- **Gemini live models**, from Google's own model list read with the Gemini key kept for Live voice: each model whose methods include `bidiGenerateContent` (`src/core/call/liveVoiceKeys.ts`).
  The list is read again when Settings asks for the group and when the key changes.

A pick is kept only after two things:

1. **Its source's approval screen.**
   The first pick from xAI or from Google opens a consent dialog naming what goes to the provider, what it costs and that nothing is sent until a call (`liveVoiceConsent`, `src/shared/liveVoice.ts`).
   Its version is `LIVE_VOICE_APPROVAL_VERSION`; a newer screen asks again before a call uses that source.
2. **One test call.**
   The model is sent fixed words (`TEST_CALL_WORDS`, `src/core/prompts/liveVoiceCall.ts`) and passes once it both spoke and called `work` within `TEST_CALL_MS`.
   A model that answered without both is marked as one that cannot call, and the earlier pick stays.
   A test call that ends or runs out with neither, and a provider closing the connection during setup, mark nothing: a quota close or an expired token reads the same way, so they say nothing about the model.

**Turn calls off** forgets the pick; approvals stay.

### The Gemini key

The key is a Secrets entry of its own (consumer `live-voice`, `docs/secrets.md`), added through a write-only dialog; nothing reads it back.
Secrets applies it to two requests to Google alone: the live model list, and a one-session token (`auth_tokens`) for each call and test call, which opens within two minutes and holds for at most thirty.
The session itself carries only that token, so the key never reaches the call or its address.

## A call

`inf:call:start` opens a call for the window or phone that asks (`Calls`, `src/core/call/calls.ts`); one call at a time, whichever computer or phone started it.
Its pushes, `inf:call:live`, go to that window or phone alone: state (`connecting`, `live`, `ended` with why), the voice's audio, a cut when the person talks over it, words heard and said, and how many requests are still working.
It ends when the person hangs up (`endCall`), the window goes, the provider closes it, or it fails; while a call is on the dictation key does nothing else and the ambient music hushes.

### What the voice is told

The voice opens with the served call instructions and one tool, `work` (`src/core/prompts/liveVoiceCall.ts`): it is the first mate, answers small talk and what the card in front says straight away, and calls `work` with the person's own words for anything to do, change or look up.
While work runs it says a short first-person acknowledgement, and it says a result as its own.

### The card in front

The window or phone names the card in front at the start and whenever it changes (`inf:call:card`); the voice gets its title, words and choices (`cardNote`).
Grok reads no conversation item as context, so the card rides the session's instructions; Gemini gets it as a note in the conversation that asks no reply.

### The bridge

Each `work` call goes to the first mate's real turn loop (`FirstmateAgent.converse`) as a message marked spoken, with the card in front as its visible card.
A spoken message is saved like a typed one, with `captain_asks.spoken = 1`, and the first mate's wake carries a note that it was spoken: it answers every spoken message since its last reply in one or two short sentences for the ear, puts anything longer and any choice on a card, and asks on a card for an action that needs the person's own typed words (`SPOKEN_ON_A_CALL_NOTE`, `src/core/orchestrator/wakes.ts`).
A spoken message keeps no captain text (`captainAskText`), so the correction detector and a retry never read it as typed input, and its authority is marked spoken (`ActionAuthority.spoken`), so a direction cannot cite it as heard from `turn` (docs/knowledge.md, "Heard from the captain").
It still passes the holds an ask passes, such as the card-question hold, and the actions that need the person's own typed words and every merge stay on cards.

`CallBridge` (`src/core/call/callBridge.ts`) matches the first mate's replies to the voice's requests:

- A reply answers every open request whose message opened no later than the message it answers; the newest of them is spoken, and the rest are added without a reply of their own, so the voice speaks once.
- A request whose message never opened is answered at once with the failed result.
- A request still open after `WORK_WAIT_MS` is answered with the slow result, which says the answer will come in the conversation, where the first mate's later reply lands.
- A failed first mate turn answers every open request with the failed result.

`src/core/call/callBridge.test.ts` checks this over every order of two requests and their replies, failures and waits up to five events.

### Audio

The window captures with Chromium's echo cancellation, noise suppression and gain control on, at 16 kHz mono, in pieces of about 100 ms (`CallCapture`, `src/renderer/src/call/callAudio.ts`), and plays the voice at 24 kHz in the same window, so the echo canceller hears what it plays.
Audio is only ever in memory: nothing writes it to disk (D-13).
The main process allows the window's microphone during a call even with dictation off (`src/main/callsHere.ts`).

## From another computer

A window that works as a view of another computer (`docs/view.md`) starts the same call: the first mate's computer holds it, with the live voice model picked there, and the provider's sign-in or key never leaves that computer.
The window's speech, the voice's speech and the card in front travel over the paired connection, encrypted end to end, as the rest of the window's work does (`docs/connection.md`).
Straight to the provider would save the hop, but it would hand each device a session secret, reach a server the devices otherwise never meet, and build every provider's protocol again on each phone.

The microphone and the loudspeaker are the window's own, and the window's own program allows the microphone only while a call is on there.
A call ends when its connection ends, and the first mate's word of that end has no connection left to come by, so the window's side ends it there too with the reason `listener-gone` and the microphone closes (`CallsOverLink`, `src/main/callsHere.ts`).
A first mate whose welcome lacks `live-voice-calls` refuses the start as any call it does not know.

## From a phone

The iPhone, iPad and Android apps hold the same call over the same connection; what they send and hear is the same 16 kHz and 24 kHz speech.
`PhoneCall` is the phone's side, one port in each kit (`PhoneCall.swift`, `PhoneCall.kt`), and `PhoneCallSound` in each app is its microphone and loudspeaker.
A phone offers Call only to a home whose welcome lists `live-voice-calls` and that lets the phone act.

A press of Call goes in this order, so a person is asked for the microphone only when a call can open:

1. The phone asks the home whether a live voice model is picked and its sign-in or key holds (`inf:settings:live-voice`).
2. The phone asks for the microphone, the first time only.
3. The home opens the call, and then the phone opens its sound.

A hang-up at any step ends the call there, and a call started right after waits until the one before has its answer and its sound has closed.

**Sound.**
Both apps use the phone's own voice processing, which keeps the voice on the loudspeaker out of the microphone: voice processing on the audio engine on iOS, and the voice-call source with the echo canceller on Android.
A phone that will not open it opens no call.
Speech leaves in pieces of 100 ms; past two seconds of pieces the home has not answered, new speech is dropped rather than heard late.

**Mute.**
While muted the phone sends one second of silence, so the voice answers what was said just before, and then nothing.
Nothing said while muted leaves the phone.

**What ends it.**
End, a lost connection, another app or a phone call taking the sound, and leaving the app each end the call and close the microphone.
Neither app holds a call in the background or behind the lock screen; while a call is on, the screen stays awake.
Showing another computer ends the call too.
A call that ended without End, or could not start, leaves one line under the message box with what to do: Call again, Try again or Open Settings.

**The look** is the Mac's in the message box: Call stands where Send does while the box is empty, the box takes the accent's edge and grows by a row with End, who speaks, the time and Mute, and the words of the call stand in the last round's place.
While the message box is out of sight a small chip stands for the row.
A message said on a call wears a voice mark before its bubble.

`PhoneCallTests` (iOS, orders of up to three events from eight starting points) and `PhoneCallTest` (Android, up to four from seven) try every order of a call's nine events, and check that speech leaves only while the call is live and not muted, and that the microphone is shut after every end.

## The record and usage

The person's spoken words reach the record as the messages the first mate answers, marked spoken; the first mate's replies are its own replies.
The provider's transcript of the call stays in the window's memory for captions and goes with it.
A call's tokens land in usage with the task id `live-voice-call`, and a test call's with `live-voice-check`, on the Grok account or as Google's model, so both count as other work (`docs/usage.md`).
Usage holds only what the provider reports: a call's minutes are not recorded, and a provider that reports no tokens, as Grok Voice does, leaves nothing in usage.

## Stand-ins

`GrokVoiceStandIn` (`src/core/call/grokVoiceStandIn.ts`) answers xAI's realtime protocol for tests and journeys: it accepts the session, answers typed words by calling `work` and speaking, and speaks each work result it is asked to reply to.
`INFINITARY_LIVE_VOICE_GROK_URL` and `INFINITARY_LIVE_VOICE_GEMINI_URL` (`src/core/standIns.ts`) point a development run or a journey at a stand-in; the hermetic launcher points both at a closed port, so no journey reaches xAI or Google.
A stand-in proves what the app sends and does, never what a real voice model says.
