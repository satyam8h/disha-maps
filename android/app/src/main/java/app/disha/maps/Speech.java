package app.disha.maps;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Spoken turn-by-turn instructions through the phone's own text-to-speech engine. Unlike the
 * browser's speech, it keeps working with the screen off, and it asks other apps (music, podcasts)
 * to turn down for each instruction instead of stopping them.
 *
 * speak() answers false when the engine has no voice for the language; the web page then falls
 * back to the browser's speech.
 */
final class Speech {
    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioManager audio;
    private final AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();
    private final Set<String> inFlight = new HashSet<>();

    private TextToSpeech tts;
    private boolean ready;
    private boolean failed;
    private Locale current;
    private AudioFocusRequest focus;
    private int counter;

    private String queuedText;
    private String queuedLang;
    private boolean queuedInterrupt;

    Speech(Context appContext) {
        this.context = appContext;
        this.audio = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
    }

    /** Start the engine ahead of the first instruction so it is not late. */
    void warmUp() {
        synchronized (this) {
            if (tts != null || failed) {
                return;
            }
        }
        main.post(new Runnable() {
            @Override
            public void run() {
                create();
            }
        });
    }

    boolean speak(String text, String lang, boolean interrupt) {
        if (text == null || text.isEmpty()) {
            return true;
        }
        synchronized (this) {
            if (failed) {
                return false;
            }
            if (!ready) {
                // the engine is still starting: remember the latest thing to say and say it when ready
                if (interrupt || queuedText == null) {
                    queuedText = text;
                    queuedLang = lang;
                    queuedInterrupt = interrupt;
                }
                if (tts == null) {
                    main.post(new Runnable() {
                        @Override
                        public void run() {
                            create();
                        }
                    });
                }
                return true;
            }
        }
        return speakNow(text, lang, interrupt);
    }

    void stop() {
        synchronized (this) {
            queuedText = null;
            inFlight.clear();
        }
        final TextToSpeech engine = tts;
        if (engine != null) {
            try {
                engine.stop();
            } catch (RuntimeException ignored) {
                // the engine went away: nothing is speaking
            }
        }
        abandonFocus();
    }

    void shutdown() {
        stop();
        synchronized (this) {
            ready = false;
            if (tts != null) {
                try {
                    tts.shutdown();
                } catch (RuntimeException ignored) {
                    // already gone
                }
                tts = null;
            }
        }
    }

    // ---------------------------------------------------------------------------------------------

    private void create() {
        synchronized (this) {
            if (tts != null || failed) {
                return;
            }
        }
        try {
            TextToSpeech engine = new TextToSpeech(context, new TextToSpeech.OnInitListener() {
                @Override
                public void onInit(int status) {
                    onEngine(status);
                }
            });
            synchronized (this) {
                tts = engine;
            }
        } catch (RuntimeException e) {
            synchronized (this) {
                failed = true;
            }
        }
    }

    private void onEngine(int status) {
        String text;
        String lang;
        boolean interrupt;
        synchronized (this) {
            if (tts == null) {
                return;
            }
            if (status != TextToSpeech.SUCCESS) {
                failed = true;
                try {
                    tts.shutdown();
                } catch (RuntimeException ignored) {
                    // nothing to clean up
                }
                tts = null;
                queuedText = null;
                return;
            }
            tts.setAudioAttributes(attrs);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String utteranceId) { }

                @Override
                public void onDone(String utteranceId) {
                    finished(utteranceId);
                }

                @Override
                public void onError(String utteranceId) {
                    finished(utteranceId);
                }

                @Override
                public void onStop(String utteranceId, boolean interrupted) {
                    finished(utteranceId);
                }
            });
            ready = true;
            text = queuedText;
            lang = queuedLang;
            interrupt = queuedInterrupt;
            queuedText = null;
        }
        if (text != null) {
            speakNow(text, lang, interrupt);
        }
    }

    private boolean speakNow(String text, String lang, boolean interrupt) {
        final TextToSpeech engine;
        synchronized (this) {
            engine = tts;
        }
        if (engine == null) {
            return false;
        }
        try {
            Locale wanted = Locale.forLanguageTag(lang == null || lang.isEmpty() ? "en-US" : lang);
            if (!wanted.equals(current)) {
                if (engine.isLanguageAvailable(wanted) < TextToSpeech.LANG_AVAILABLE) {
                    return false;
                }
                engine.setLanguage(wanted);
                current = wanted;
            }
            String id;
            synchronized (this) {
                if (interrupt) {
                    inFlight.clear();
                }
                id = "d" + (++counter);
                inFlight.add(id);
            }
            requestFocus();
            Bundle params = new Bundle();
            int result = engine.speak(text, interrupt ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, params, id);
            if (result != TextToSpeech.SUCCESS) {
                finished(id);
                return false;
            }
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private void finished(String id) {
        boolean idle;
        synchronized (this) {
            inFlight.remove(id);
            idle = inFlight.isEmpty();
        }
        if (idle) {
            abandonFocus();
        }
    }

    private void requestFocus() {
        if (audio == null) {
            return;
        }
        if (focus == null) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(new AudioManager.OnAudioFocusChangeListener() {
                        @Override
                        public void onAudioFocusChange(int change) { }
                    })
                    .build();
        }
        audio.requestAudioFocus(focus);
    }

    private void abandonFocus() {
        if (audio != null && focus != null) {
            audio.abandonAudioFocusRequest(focus);
        }
    }
}
