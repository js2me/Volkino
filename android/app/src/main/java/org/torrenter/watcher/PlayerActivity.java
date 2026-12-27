package org.torrenter.watcher;

import android.app.*;
import android.content.*;
import android.media.AudioManager;
import android.content.res.ColorStateList;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import org.json.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import org.videolan.libvlc.*;
import org.videolan.libvlc.util.VLCVideoLayout;
import java.util.ArrayList;
import java.util.Locale;

/** Native decoding avoids WebView's device-dependent audio codec support. */
public final class PlayerActivity extends Activity {
    private LibVLC vlc;
    private MediaPlayer player;
    private VLCVideoLayout surface;
    private FrameLayout controls;
    private LinearLayout optionsPanel, episodesPanel;
    private TextView status;
    private ProgressBar buffering;
    private Button audioButton, subtitleButton, fitButton, rateButton, sleepButton;
    private static final float[] RATES = {0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f};
    private static final int[] SLEEP_MINUTES = {0, 5, 15, 30, 45, 60, 90};
    private float rate = 1f;
    private long sleepUntil;
    private boolean pausedByTimer;
    private JSONArray episodes = new JSONArray();
    private long nextFileId = -1;
    private int fitMode;
    private static final int ZOOM = 3;
    private static final String[] FIT_LABELS = {
        "Исходные пропорции", "Заполнить с обрезкой", "Растянуть на весь экран", "Увеличить на 33%"
    };
    private static final int TEXT = 0xfff5f4ec, ACCENT = 0xffa8dfc1;
    private TextView time;
    private Button pause;
    private SeekBar timeline;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long resume, position, duration, lastPublish;
    private boolean completed, seeking, viewsAttached;
    private int restoreAudioTrack = -1;
    private int restoreSubtitleTrack = Integer.MIN_VALUE;
    private String trackScope, preferredAudio, preferredSubtitle;
    private int step;
    private AudioManager audio;
    private final AudioManager.OnAudioFocusChangeListener audioFocus = change -> {
        if (change < 0 && player != null) player.pause();
    };
    private final Runnable hide = this::hideControls;
    private final Runnable tick = new Runnable() {
        public void run() {
            if (player == null) return;
            checkSleepTimer();
            position = resume > 0 ? resume : Math.max(0, player.getTime()); duration = Math.max(0, player.getLength());
            if (!seeking) timeline.setProgress(duration > 0 ? (int)(position * 1000 / duration) : 0);
            if (!seeking) updateTime(position);
            if (optionsPanel.getVisibility() == View.VISIBLE) updateAudio();
            if (SystemClock.elapsedRealtime() - lastPublish >= 5000) { publish(false, null); lastPublish = SystemClock.elapsedRealtime(); }
            handler.postDelayed(this, 1000);
        }
    };
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        audio = (AudioManager)getSystemService(AUDIO_SERVICE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(5894);
        FrameLayout root = new FrameLayout(this) {
            @Override protected void onMeasure(int widthSpec, int heightSpec) {
                // LibVLC fits its SurfaceView inside this frame and resets the layout
                // on attach. Size it from the viewport each pass, never from the previous zoom.
                LayoutParams bounds = (LayoutParams)surface.getLayoutParams();
                bounds.width = fitMode == ZOOM ? zoomSize(MeasureSpec.getSize(widthSpec)) : LayoutParams.MATCH_PARENT;
                bounds.height = fitMode == ZOOM ? zoomSize(MeasureSpec.getSize(heightSpec)) : LayoutParams.MATCH_PARENT;
                // Android 6 rounds negative SurfaceView window coordinates towards zero
                // after adding half a pixel, shifting both edges by one physical pixel.
                int offset = fitMode == ZOOM && Build.VERSION.SDK_INT == 23 ? -1 : 0;
                bounds.leftMargin = bounds.topMargin = offset;
                super.onMeasure(widthSpec, heightSpec);
            }
        };
        root.setBackgroundColor(0xff000000);
        surface = new VLCVideoLayout(this); root.addView(surface, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
        controls = new FrameLayout(this);
        root.addView(controls, new FrameLayout.LayoutParams(-1, -1));
        LinearLayout top = column(); top.setPadding(dp(28), dp(24), dp(28), dp(32));
        top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xee000000, 0xcc000000, 0xaa000000, 0x00000000}));
        top.setClickable(true);
        controls.addView(top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        optionsPanel = column(); optionsPanel.setVisibility(View.GONE); top.addView(optionsPanel);
        LinearLayout optionButtons = row(optionsPanel);
        audioButton = option(optionButtons, 154, () -> openTrackPicker(false));
        subtitleButton = option(optionButtons, 154, () -> openTrackPicker(true));
        fitButton = option(optionButtons, 238, () -> { fitMode = (fitMode + 1) % FIT_LABELS.length; applyFit(); });
        float savedRate = getPreferences(MODE_PRIVATE).getFloat("playbackRate", 1f);
        for (float candidate : RATES) if (candidate == savedRate) rate = candidate;
        sleepUntil = state == null ? getIntent().getLongExtra("sleepUntil", 0) : state.getLong("sleepUntil");
        pausedByTimer = state != null && state.getBoolean("pausedByTimer");
        rateButton = option(optionButtons, 124, this::openRatePicker);
        optionText(rateButton, "Скорость", rateLabel(rate));
        sleepButton = option(optionButtons, 138, this::openSleepPicker);
        Button done = option(optionButtons, 102, () -> { optionsPanel.setVisibility(View.GONE); showControls(); focusControls(); });
        done.setText("Готово");
        TextView title = label(getIntent().getStringExtra("title"), 23);
        title.setMaxLines(2); title.setEllipsize(TextUtils.TruncateAt.END); top.addView(title);
        status = label("Буферизация · загружаем видео…", 15); status.setTextColor(0xffc6cec7); top.addView(status);

        LinearLayout bottomPanel = column(); bottomPanel.setPadding(dp(28), dp(36), dp(28), dp(18));
        bottomPanel.setClickable(true);
        bottomPanel.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0x00000000, 0xee000000}));
        controls.addView(bottomPanel, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        LinearLayout buttons = row(bottomPanel);
        step = Math.max(1, Math.min(3600, getIntent().getIntExtra("step", 30)));
        if (isTV()) add(buttons, "Назад", this::finish);
        add(buttons, "−" + step + " сек", () -> seek(-step));
        if (isTV()) pause = add(buttons, "Пауза", this::toggle);
        add(buttons, "+" + step + " сек", () -> seek(step));
        add(buttons, "Серии", this::openEpisodes);
        add(buttons, "Настройки плеера", this::openOptions);
        timeline = new SeekBar(this); timeline.setMax(1000);
        timeline.setPadding(dp(8), 0, dp(8), 0);
        timeline.setProgressTintList(ColorStateList.valueOf(ACCENT));
        timeline.setThumbTintList(ColorStateList.valueOf(ACCENT));
        timeline.setProgressBackgroundTintList(ColorStateList.valueOf(0x66ffffff));
        bottomPanel.addView(timeline, new LinearLayout.LayoutParams(-1, dp(48)));
        time = label("0:00 / 0:00", 17); bottomPanel.addView(time);
        episodesPanel = column(); episodesPanel.setVisibility(View.GONE); bottomPanel.addView(episodesPanel);
        buffering = new ProgressBar(this); buffering.setIndeterminateTintList(ColorStateList.valueOf(ACCENT));
        root.addView(buffering, new FrameLayout.LayoutParams(dp(42), dp(42), Gravity.CENTER));
        setContentView(root);
        root.setOnClickListener(v -> {
            if (!isTV()) { toggle(); showControls(); }
            else if (controls.getVisibility() == View.VISIBLE) hideControls(); else showControls();
        });
        try { episodes = new JSONArray(getIntent().getStringExtra("episodes")); } catch (Exception ignored) { }
        fitMode = getPreferences(MODE_PRIVATE).getInt("fitMode", 0);
        trackScope = getIntent().getStringExtra("trackScope");
        if (!TextUtils.isEmpty(trackScope)) {
            preferredAudio = getPreferences(MODE_PRIVATE).getString("audio:" + trackScope, null);
            preferredSubtitle = getPreferences(MODE_PRIVATE).getString("subtitles:" + trackScope, null);
        }
        if (state != null) { fitMode = state.getInt("fitMode", fitMode); restoreSubtitleTrack = state.getInt("subtitleTrack", Integer.MIN_VALUE); }
        timeline.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onStartTrackingTouch(SeekBar bar) { seeking = true; handler.removeCallbacks(hide); }
            public void onProgressChanged(SeekBar bar, int progress, boolean user) {
                if (user && duration > 0) updateTime(duration * progress / 1000);
            }
            public void onStopTrackingTouch(SeekBar bar) {
                if (player != null && player.isSeekable() && duration > 0) player.setTime(duration * bar.getProgress() / 1000);
                seeking = false; showControls();
            }
        });
        resume = state != null ? state.getLong("position") : getIntent().getLongExtra("position", 0);
        position = resume;
        try {
            ArrayList<String> options = new ArrayList<>();
            vlc = new LibVLC(this, options); player = new MediaPlayer(vlc);
            player.setAudioDigitalOutputEnabled(false);
            player.attachViews(surface, null, false, false);
            viewsAttached = true;
            applyFit();
            player.setEventListener(event -> {
                if (resume > 0 && (event.type == MediaPlayer.Event.Playing || event.type == MediaPlayer.Event.SeekableChanged) && player.isSeekable()) { player.setTime(resume); resume = 0; }
                if (event.type == MediaPlayer.Event.Playing) {
                    if (pausedByTimer) { player.pause(); return; }
                    if (player.getRate() != rate) player.setRate(rate);
                    if (restoreAudioTrack >= 0 && player.setAudioTrack(restoreAudioTrack)) restoreAudioTrack = -1;
                    if (restoreSubtitleTrack != Integer.MIN_VALUE && player.setSpuTrack(restoreSubtitleTrack)) restoreSubtitleTrack = Integer.MIN_VALUE;
                    restorePreferredTracks();
                    if (pause != null) pause.setText("Пауза"); status.setText(""); buffering.setVisibility(View.GONE); showControls();
                } else if ((event.type == MediaPlayer.Event.ESAdded || event.type == MediaPlayer.Event.ESSelected) && player.isPlaying()) {
                    restorePreferredTracks();
                } else if (event.type == MediaPlayer.Event.Paused) { if (pause != null) pause.setText("Продолжить"); status.setText(pauseLabel()); showControls(); }
                else if (event.type == MediaPlayer.Event.Buffering) {
                    boolean waiting = !pausedByTimer && event.getBuffering() < 100;
                    buffering.setVisibility(waiting ? View.VISIBLE : View.GONE);
                    status.setText(waiting ? "Буферизация · " + (int)event.getBuffering() + "%" : player.isPlaying() ? "" : pauseLabel());
                }
                else if (event.type == MediaPlayer.Event.EndReached) { completed = true; finish(); }
                else if (event.type == MediaPlayer.Event.EncounteredError) {
                    publish(true, "Не удалось воспроизвести видео. Проверьте поток или выберите другое качество."); finish();
                }
            });
            Media media = new Media(vlc, Uri.parse(getIntent().getStringExtra("url")));
            media.setHWDecoderEnabled(true, false);
            media.addOption(":network-caching=1500");
            player.setMedia(media); media.release();
            if (pausedByTimer) pauseForSleep();
            else if (!checkSleepTimer()) player.play();
            updateTime(position);
            focusControls(); showControls();
        } catch (Exception | LinkageError e) { publish(true, "Не удалось запустить видеоплеер"); finish(); }
    }
    private boolean isTV() { return (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_TYPE_MASK) == android.content.res.Configuration.UI_MODE_TYPE_TELEVISION; }
    private void focusControls() { if (pause != null) pause.requestFocus(); else timeline.requestFocus(); }
    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout layout = new LinearLayout(this); layout.setOrientation(LinearLayout.VERTICAL); return layout; }
    private TextView label(String text, int size) {
        TextView view = new TextView(this); view.setText(text); view.setTextColor(TEXT); view.setTextSize(size);
        view.setShadowLayer(dp(3), 0, dp(1), 0xff000000);
        view.setPadding(0, dp(4), 0, dp(4)); return view;
    }
    private LinearLayout row(LinearLayout parent) {
        HorizontalScrollView scroll = new HorizontalScrollView(this);
        scroll.setHorizontalScrollBarEnabled(parent == optionsPanel);
        if (parent == optionsPanel) {
            scroll.setFillViewport(true);
            scroll.setScrollbarFadingEnabled(false);
        }
        scroll.setClipToPadding(false); scroll.setPadding(dp(4), dp(4), dp(4), dp(4));
        LinearLayout row = new LinearLayout(this); row.setGravity(Gravity.CENTER_VERTICAL); scroll.addView(row);
        parent.addView(scroll, new LinearLayout.LayoutParams(-1, -2)); return row;
    }
    private GradientDrawable rounded(int color, boolean focus) {
        GradientDrawable shape = new GradientDrawable(); shape.setColor(color); shape.setCornerRadius(dp(6));
        if (focus) shape.setStroke(dp(2), ACCENT); return shape;
    }
    private Button add(LinearLayout row, String text, Runnable action) {
        Button button = new Button(this); button.setText(text); button.setAllCaps(false);
        button.setTextSize(18); button.setTextColor(TEXT); button.setGravity(Gravity.CENTER);
        button.setMinWidth(0); button.setMinimumWidth(0); button.setMinHeight(dp(54));
        button.setPadding(dp(20), dp(12), dp(20), dp(12)); button.setStateListAnimator(null);
        StateListDrawable background = new StateListDrawable();
        background.addState(new int[]{android.R.attr.state_pressed}, rounded(0xff293a32, true));
        background.addState(new int[]{android.R.attr.state_focused}, rounded(0xff293a32, true));
        background.addState(new int[]{}, rounded(0xff2a302c, false)); button.setBackground(background);
        button.setOnClickListener(v -> { action.run(); showControls(); });
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, -2); params.setMargins(0, 0, dp(12), 0);
        row.addView(button, params); return button;
    }
    // Let each option grow on TV. On phones the minimum widths keep the row scrollable.
    private Button option(LinearLayout row, int width, Runnable action) {
        Button button = add(row, "", action);
        button.setMinHeight(dp(70));
        button.setPadding(dp(10), dp(8), dp(10), dp(8));
        button.setMaxLines(2);
        button.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams params = (LinearLayout.LayoutParams)button.getLayoutParams();
        params.width = dp(width);
        params.weight = 1;
        button.setLayoutParams(params);
        return button;
    }
    private void optionText(Button button, String title, String value) {
        String text = title + "\n" + value;
        int color = button.isEnabled() ? TEXT : 0xffc0c5ce;
        if (text.contentEquals(button.getText()) && button.getCurrentTextColor() == color) return;
        SpannableString styled = new SpannableString(text);
        styled.setSpan(new RelativeSizeSpan(.84f), 0, title.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        styled.setSpan(new ForegroundColorSpan(button.isEnabled() ? ACCENT : color), 0, title.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        button.setTextColor(color);
        button.setText(styled);
    }
    private boolean panelOpen() { return optionsPanel.getVisibility() == View.VISIBLE || episodesPanel.getVisibility() == View.VISIBLE; }
    private void hideControls() {
        handler.removeCallbacks(hide); controls.setVisibility(View.GONE);
        optionsPanel.setVisibility(View.GONE); episodesPanel.setVisibility(View.GONE);
    }
    private void showControls() {
        controls.setVisibility(View.VISIBLE); handler.removeCallbacks(hide);
        if (player != null && player.isPlaying() && !seeking && !panelOpen()) handler.postDelayed(hide, 5000);
    }
    private static int zoomSize(int size) {
        // Add the same number of physical pixels on each side, even for odd screen sizes.
        return size + 2 * Math.round(size * .165f);
    }
    private void applyFit() {
        if (fitMode < 0 || fitMode >= FIT_LABELS.length) fitMode = 0;
        surface.requestLayout();
        if (player != null) player.setVideoScale(
            fitMode == 1 ? MediaPlayer.ScaleType.SURFACE_FIT_SCREEN :
            fitMode == 2 ? MediaPlayer.ScaleType.SURFACE_FILL :
            MediaPlayer.ScaleType.SURFACE_BEST_FIT);
        optionText(fitButton, "Изображение", FIT_LABELS[fitMode]);
        getPreferences(MODE_PRIVATE).edit().putInt("fitMode", fitMode).apply();
    }
    private void openOptions() {
        episodesPanel.setVisibility(View.GONE); optionsPanel.setVisibility(View.VISIBLE); updateAudio();
        updateTime(position);
        showControls(); fitButton.requestFocus();
    }
    private void openEpisodes() {
        optionsPanel.setVisibility(View.GONE); episodesPanel.removeAllViews();
        episodesPanel.addView(label("Файлы в этой папке", 20));
        LinearLayout cards = row(episodesPanel);
        for (int i = 0; i < episodes.length(); i++) {
            JSONObject episode = episodes.optJSONObject(i); if (episode == null) continue;
            long id = episode.optLong("id", -1); boolean selected = episode.optBoolean("current");
            Button card = add(cards, (selected ? "▶ " : "") + episode.optString("title"), () -> {
                if (selected) { episodesPanel.setVisibility(View.GONE); return; }
                nextFileId = id; finish();
            });
            card.setMaxWidth(dp(300)); card.setMaxLines(2); card.setEllipsize(TextUtils.TruncateAt.END);
            if (selected) card.setTextColor(ACCENT);
        }
        if (episodes.length() == 0) episodesPanel.addView(label("Список файлов недоступен", 16));
        add(cards, "Готово", () -> episodesPanel.setVisibility(View.GONE));
        episodesPanel.setVisibility(View.VISIBLE); showControls();
    }
    private void toggle() { if (player != null) { if (player.isPlaying()) player.pause(); else play(); } }
    private void play() {
        if (player == null || !viewsAttached) return;
        if (pausedByTimer) {
            pausedByTimer = false;
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        player.play();
    }
    private void seek(int seconds) {
        if (player != null && player.isSeekable()) player.setTime(Math.max(0, Math.min(Math.max(0, player.getLength()-1000), player.getTime() + seconds * 1000L)));
        showControls();
    }
    private ArrayList<MediaPlayer.TrackDescription> audioTracks() {
        ArrayList<MediaPlayer.TrackDescription> audible = new ArrayList<>();
        MediaPlayer.TrackDescription[] tracks = player == null ? null : player.getAudioTracks();
        if (tracks != null) for (MediaPlayer.TrackDescription track : tracks) if (track.id >= 0) audible.add(track);
        return audible;
    }
    private void updateAudio() {
        ArrayList<MediaPlayer.TrackDescription> tracks = audioTracks();
        int current = trackIndex(tracks, player == null ? -1 : player.getAudioTrack());
        String name = current >= 0 ? displayTrack(tracks, current)
            : tracks.isEmpty() ? "Нет дорожек" : tracks.size() == 1 ? "Одна дорожка" : "Выбрать";
        audioButton.setEnabled(tracks.size() > 1);
        optionText(audioButton, "Аудио", name);
        updateSubtitles();
    }
    private void cycleAudio() {
        ArrayList<MediaPlayer.TrackDescription> tracks = audioTracks();
        if (tracks.size() < 2) return;
        int current = trackIndex(tracks, player.getAudioTrack());
        chooseAudio(tracks, (current + 1) % tracks.size());
    }
    private void chooseAudio(ArrayList<MediaPlayer.TrackDescription> tracks, int index) {
        if (player == null) return;
        int id = tracks.get(index).id;
        if (player.getAudioTrack() == id || player.setAudioTrack(id)) {
            preferredAudio = null;
            saveTrackChoice("audio", tracks, index);
        } else Toast.makeText(this, "Не удалось переключить аудиодорожку", Toast.LENGTH_SHORT).show();
        updateAudio();
    }
    private ArrayList<MediaPlayer.TrackDescription> subtitleTracks() {
        ArrayList<MediaPlayer.TrackDescription> subtitles = new ArrayList<>();
        MediaPlayer.TrackDescription[] tracks = player == null ? null : player.getSpuTracks();
        if (tracks != null) for (MediaPlayer.TrackDescription track : tracks) if (track.id >= 0) subtitles.add(track);
        return subtitles;
    }
    private void updateSubtitles() {
        ArrayList<MediaPlayer.TrackDescription> tracks = subtitleTracks();
        int current = trackIndex(tracks, player == null ? -1 : player.getSpuTrack());
        String name = current >= 0 ? displayTrack(tracks, current) : tracks.isEmpty() ? "Нет дорожек" : "Выключены";
        subtitleButton.setEnabled(!tracks.isEmpty());
        optionText(subtitleButton, "Субтитры", name);
    }
    private void chooseSubtitles(ArrayList<MediaPlayer.TrackDescription> tracks, int index) {
        if (player == null) return;
        int next = index < 0 ? -1 : tracks.get(index).id;
        if (player.getSpuTrack() == next || player.setSpuTrack(next)) {
            preferredSubtitle = null;
            saveTrackChoice("subtitles", tracks, index);
        } else Toast.makeText(this, "Не удалось переключить субтитры", Toast.LENGTH_SHORT).show();
        updateSubtitles();
    }
    private int trackIndex(ArrayList<MediaPlayer.TrackDescription> tracks, int id) {
        for (int i = 0; i < tracks.size(); i++) if (tracks.get(i).id == id) return i;
        return -1;
    }
    private String displayTrack(ArrayList<MediaPlayer.TrackDescription> tracks, int index) {
        String name = tracks.get(index).name;
        return TextUtils.isEmpty(name) ? "Дорожка " + (index + 1) : name;
    }
    private void openTrackPicker(boolean subtitles) {
        ArrayList<MediaPlayer.TrackDescription> tracks = subtitles ? subtitleTracks() : audioTracks();
        if (player == null || tracks.size() < (subtitles ? 1 : 2)) return;
        Button trigger = subtitles ? subtitleButton : audioButton;
        int offset = subtitles ? 1 : 0;
        CharSequence[] labels = new CharSequence[tracks.size() + offset];
        if (subtitles) labels[0] = "Выключены";
        for (int i = 0; i < tracks.size(); i++) labels[i + offset] = displayTrack(tracks, i);
        int current = trackIndex(tracks, subtitles ? player.getSpuTrack() : player.getAudioTrack());
        int checked = current + offset;
        openPicker(subtitles ? "Субтитры" : "Аудиодорожка", trigger, labels, checked, which -> {
            if (subtitles) chooseSubtitles(tracks, which - offset);
            else chooseAudio(tracks, which);
        });
    }
    private String rateLabel(float value) {
        return Float.toString(value).replace(".0", "").replace('.', ',') + "×";
    }
    private void openRatePicker() {
        CharSequence[] labels = new CharSequence[RATES.length];
        int checked = 0;
        for (int i = 0; i < RATES.length; i++) {
            labels[i] = rateLabel(RATES[i]);
            if (rate == RATES[i]) checked = i;
        }
        openPicker("Скорость", rateButton, labels, checked, which -> {
            if (player == null) return;
            rate = RATES[which];
            player.setRate(rate);
            getPreferences(MODE_PRIVATE).edit().putFloat("playbackRate", rate).apply();
            optionText(rateButton, "Скорость", rateLabel(rate));
            updateTime(position);
        });
    }
    private void openSleepPicker() {
        CharSequence[] labels = new CharSequence[SLEEP_MINUTES.length];
        labels[0] = sleepUntil > 0 ? "Выключить таймер" : "Выключен";
        for (int i = 1; i < SLEEP_MINUTES.length; i++) labels[i] = SLEEP_MINUTES[i] + " мин";
        openPicker("Таймер сна", sleepButton, labels, sleepUntil > 0 ? -1 : 0, which -> {
            sleepUntil = which == 0 ? 0 : SystemClock.elapsedRealtime() + SLEEP_MINUTES[which] * 60000L;
            updateTime(position);
        });
    }
    private String pauseLabel() { return pausedByTimer ? "Пауза по таймеру сна" : "Пауза"; }
    private boolean checkSleepTimer() {
        if (sleepUntil <= 0 || SystemClock.elapsedRealtime() < sleepUntil) return false;
        sleepUntil = 0;
        pauseForSleep();
        return true;
    }
    private void pauseForSleep() {
        pausedByTimer = true;
        if (player.isPlaying()) player.pause();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (pause != null) pause.setText("Продолжить");
        status.setText(pauseLabel());
        buffering.setVisibility(View.GONE);
        publish(false, null);
        showControls();
    }
    private void updateTime(long current) {
        String remaining = sleepUntil > 0 ? format(Math.max(0, sleepUntil - SystemClock.elapsedRealtime()) + 999) : "";
        optionText(sleepButton, "Таймер сна", sleepUntil > 0 ? remaining : "Выключен");
        time.setText(format(current) + " / " + format(duration) + (rate != 1f ? "   ·   " + rateLabel(rate) : "")
            + (sleepUntil > 0 ? "   ·   Пауза через " + remaining : ""));
    }
    private interface Choice { void select(int index); }
    private void openPicker(String title, Button trigger, CharSequence[] labels, int checked, Choice choice) {
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(title)
            .setSingleChoiceItems(labels, checked, (list, which) -> { choice.select(which); list.dismiss(); })
            .create();
        dialog.setOnShowListener(ignored -> {
            ListView list = dialog.getListView();
            if (!list.isInTouchMode()) {
                list.requestFocus();
                list.setSelection(Math.max(0, checked));
            }
        });
        dialog.setOnDismissListener(ignored -> trigger.post(() -> {
            if (isFinishing() || optionsPanel.getVisibility() != View.VISIBLE) return;
            showControls();
            if (!trigger.requestFocus() && !trigger.isInTouchMode()) fitButton.requestFocus();
        }));
        dialog.show();
    }
    private String trackName(MediaPlayer.TrackDescription track) {
        return track.name == null ? "" : track.name.trim().toLowerCase(Locale.ROOT);
    }
    private void saveTrackChoice(String type, ArrayList<MediaPlayer.TrackDescription> tracks, int index) {
        if (TextUtils.isEmpty(trackScope)) return;
        String value = "off";
        if (index >= 0) {
            String name = trackName(tracks.get(index));
            int occurrence = 0;
            for (int i = 0; i < index; i++) if (name.equals(trackName(tracks.get(i)))) occurrence++;
            value = new JSONArray().put(name).put(occurrence).toString();
        }
        getPreferences(MODE_PRIVATE).edit().putString(type + ":" + trackScope, value).apply();
    }
    private int preferredTrack(ArrayList<MediaPlayer.TrackDescription> tracks, String choice) {
        try {
            JSONArray saved = new JSONArray(choice);
            String name = saved.getString(0);
            int occurrence = saved.getInt(1);
            for (MediaPlayer.TrackDescription track : tracks)
                if (name.equals(trackName(track)) && occurrence-- == 0) return track.id;
        } catch (JSONException ignored) { }
        return -1;
    }
    private void restorePreferredTracks() {
        if (preferredAudio != null) {
            int id = preferredTrack(audioTracks(), preferredAudio);
            if (id >= 0 && player.getAudioTrack() != id) player.setAudioTrack(id);
        }
        if (preferredSubtitle != null) {
            ArrayList<MediaPlayer.TrackDescription> tracks = subtitleTracks();
            boolean off = "off".equals(preferredSubtitle);
            int id = off ? -1 : preferredTrack(tracks, preferredSubtitle);
            if (!tracks.isEmpty() && (off || id >= 0) && player.getSpuTrack() != id) player.setSpuTrack(id);
        }
    }
    private String format(long ms) { long sec = ms / 1000; return sec >= 3600 ? String.format(java.util.Locale.ROOT, "%d:%02d:%02d", sec/3600, sec/60%60, sec%60) : String.format(java.util.Locale.ROOT, "%d:%02d", sec/60, sec%60); }
    private void publish(boolean closed, String error) {
        if (player != null) {
            if (resume == 0 && player.getTime() >= 0) position = player.getTime();
            if (player.getLength() > 0) duration = player.getLength();
        }
        // Explicit package prevents other apps from receiving stream history.
        Intent update = new Intent(MainActivity.PLAYER_UPDATE).setPackage(getPackageName());
        update.putExtra("token", getIntent().getStringExtra("token"));
        update.putExtra("position", position / 1000.0); update.putExtra("duration", duration / 1000.0);
        update.putExtra("closed", closed); update.putExtra("completed", completed); update.putExtra("error", error);
        if (closed && nextFileId >= 0) {
            update.putExtra("nextFileId", nextFileId);
            if (sleepUntil > 0) update.putExtra("sleepUntil", sleepUntil);
        }
        sendBroadcast(update);
    }
    @Override public void onBackPressed() {
        if (panelOpen()) { optionsPanel.setVisibility(View.GONE); episodesPanel.setVisibility(View.GONE); showControls(); focusControls(); }
        else finish();
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration config) {
        super.onConfigurationChanged(config); applyFit();
    }
    @Override public void finish() { publish(true, null); super.finish(); }
    @Override protected void onStart() {
        super.onStart();
        if (player != null) {
            if (!viewsAttached) {
                player.attachViews(surface, null, false, false);
                viewsAttached = true;
                applyFit();
                status.setText(pauseLabel());
                buffering.setVisibility(View.GONE);
                showControls();
            }
            handler.post(tick);
        }
    }
    @Override protected void onResume() {
        super.onResume(); audio.requestAudioFocus(audioFocus, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
    }
    @Override protected void onPause() { if (player != null) { player.pause(); publish(false, null); }
        audio.abandonAudioFocus(audioFocus); super.onPause(); }
    @Override protected void onStop() {
        handler.removeCallbacks(tick); handler.removeCallbacks(hide);
        if (player != null && viewsAttached) {
            // A locked screen destroys SurfaceView. Release the decoder before
            // detaching so the next play cannot keep rendering into its old surface.
            publish(false, null);
            resume = position;
            restoreAudioTrack = player.getAudioTrack();
            restoreSubtitleTrack = player.getSpuTrack();
            player.stop();
            player.detachViews();
            viewsAttached = false;
        }
        super.onStop();
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        state.putLong("position", position);
        state.putInt("fitMode", fitMode);
        state.putInt("subtitleTrack", restoreSubtitleTrack != Integer.MIN_VALUE ? restoreSubtitleTrack : player == null ? Integer.MIN_VALUE : player.getSpuTrack());
        state.putLong("sleepUntil", sleepUntil);
        state.putBoolean("pausedByTimer", pausedByTimer);
        super.onSaveInstanceState(state);
    }
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            int key = event.getKeyCode();
            if (key == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) { toggle(); return true; }
            if (key == KeyEvent.KEYCODE_MEDIA_PLAY && player != null) { play(); return true; }
            if (key == KeyEvent.KEYCODE_MEDIA_PAUSE && player != null) { player.pause(); return true; }
            if (key == KeyEvent.KEYCODE_MEDIA_REWIND) { seek(-step); return true; }
            if (key == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) { seek(step); return true; }
            if (key == KeyEvent.KEYCODE_PROG_YELLOW) { cycleAudio(); return true; }
            if (!panelOpen() && key == KeyEvent.KEYCODE_DPAD_UP) { openOptions(); return true; }
            if (!panelOpen() && key == KeyEvent.KEYCODE_DPAD_DOWN) { openEpisodes(); return true; }
            if (controls.getVisibility() != View.VISIBLE && key >= KeyEvent.KEYCODE_DPAD_UP && key <= KeyEvent.KEYCODE_DPAD_CENTER) { showControls(); focusControls(); return true; }
            if (key >= KeyEvent.KEYCODE_DPAD_UP && key <= KeyEvent.KEYCODE_DPAD_CENTER) showControls();
        }
        return super.dispatchKeyEvent(event);
    }
    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (player != null) { player.setEventListener(null); player.stop(); if (viewsAttached) player.detachViews(); player.release(); }
        if (vlc != null) vlc.release(); super.onDestroy();
    }
}
