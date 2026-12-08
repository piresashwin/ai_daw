#include "Session.h"
#include "DrumKit.h"

#include <stdexcept>

namespace
{
    [[noreturn]] void fail (const juce::String& message) { throw std::runtime_error (message.toStdString()); }

    juce::var obj() { return juce::var (new juce::DynamicObject()); }
    juce::var okResult() { auto o = obj(); o.getDynamicObject()->setProperty ("ok", true); return o; }

    juce::var with (juce::var o, const juce::Identifier& k, const juce::var& v)
    {
        o.getDynamicObject()->setProperty (k, v);
        return o;
    }

    juce::String str (const juce::var& p, const char* key) { return p[key].toString(); }
    bool has (const juce::var& p, const char* key) { return p.hasProperty (key) && ! p[key].isVoid(); }

    // Properties we keep on Tracktion's ValueTrees (saved with the Edit, covered by undo).
    const juce::Identifier dawPluginId ("dawPluginId"), dawPreset ("dawPreset"), dawKind ("dawKind"),
                           dawKey ("dawKey"), dawMarkers ("dawMarkers"), dawColor ("dawColor");

    //==============================================================================
    // Built-in plugin catalog. Ids match the P0 mock so the same agent prompts work.
    struct PluginDef
    {
        const char* id; const char* name; const char* type;
        juce::StringArray roles, presets;
        // friendly param name -> Tracktion paramID
        std::vector<std::pair<juce::String, juce::String>> params;
    };

    const std::vector<PluginDef>& catalog()
    {
        static const std::vector<PluginDef> defs {
            { "4osc", "4OSC Synth", "instrument", { "bass", "lead", "pad", "keys" }, { "Warm Pad", "Sub Bass", "Saw Lead", "Pluck", "Keys" },
              { { "cutoff", "filterFreq" }, { "resonance", "filterResonance" }, { "attack", "ampAttack" }, { "release", "ampRelease" }, { "reverb", "reverbMix" }, { "level", "masterLevel" } } },
            { "grand-piano", "Grand Piano (4OSC)", "instrument", { "keys", "piano" }, { "Concert", "Soft", "Bright" },
              { { "brightness", "filterFreq" }, { "release", "ampRelease" }, { "reverb", "reverbMix" } } },
            { "strings", "Strings Ensemble (4OSC)", "instrument", { "strings", "pad" }, { "Legato", "Pizzicato", "Warm Section" },
              { { "attack", "ampAttack" }, { "brightness", "filterFreq" }, { "release", "ampRelease" } } },
            { "drumkit-basic", "Basic Drum Kit", "instrument", { "drums" }, { "Acoustic", "808", "Boom Bap" }, {} },
            { "eq", "EQ", "effect", { "eq" }, { "Flat", "Low Cut", "Presence" },
              { { "lowGain", "Low-pass gain" }, { "lowMidGain", "Mid gain 1" }, { "highMidGain", "Mid gain 2" }, { "highGain", "High-pass gain" }, { "lowFreq", "Low-pass freq" } } },
            { "compressor", "Compressor", "effect", { "dynamics" }, { "Gentle", "Punchy" },
              { { "threshold", "threshold" }, { "ratio", "ratio" }, { "attack", "attack" }, { "release", "release" }, { "gain", "output gain" } } },
            { "limiter", "Limiter", "effect", { "dynamics", "master" }, { "Safe -1 dB" },
              { { "ceiling", "threshold" }, { "gain", "output gain" } } },
            { "reverb", "Reverb", "effect", { "space" }, { "Room", "Hall", "Plate" },
              { { "mix", "wet level" }, { "size", "room size" }, { "damping", "damping" }, { "width", "width" } } },
            { "delay", "Delay", "effect", { "space" }, { "Quarter", "Dotted Eighth" },
              { { "mix", "mix proportion" }, { "feedback", "feedback" } } },
            { "filter", "Filter", "effect", { "filter" }, { "Low Pass", "High Pass" },
              { { "cutoff", "frequency" } } },
            { "chorus", "Chorus", "effect", { "modulation" }, { "Wide" }, {} },   // chorus params are not automatable: handled by name
        };
        return defs;
    }

    const PluginDef* findDef (const juce::String& id)
    {
        for (auto& d : catalog())
            if (id == d.id) return &d;
        return nullptr;
    }

    juce::String presetList (const PluginDef& d) { return d.presets.joinIntoString (", "); }

    // Set an AutomatableParameter by real (not normalised) value.
    void setReal (te::Plugin& p, const juce::String& paramID, float value)
    {
        for (auto* ap : p.getAutomatableParameters())
            if (ap->paramID == paramID)
                { ap->setParameter (value, juce::sendNotification); return; }
    }
}

//==============================================================================
int64_t EventLog::push (const juce::String& type, const juce::String& path, const juce::var& value)
{
    std::lock_guard<std::mutex> lock (mutex);
    ++rev;
    auto o = obj();
    o.getDynamicObject()->setProperty ("rev", (juce::int64) rev);
    o.getDynamicObject()->setProperty ("type", type);
    o.getDynamicObject()->setProperty ("path", path);
    o.getDynamicObject()->setProperty ("value", value);
    events.emplace_back (rev, juce::JSON::toString (o, true).toStdString());
    while (events.size() > 500) events.pop_front();
    cv.notify_all();
    return rev;
}

std::vector<std::pair<int64_t, std::string>> EventLog::waitSince (int64_t since, int timeoutMs)
{
    std::unique_lock<std::mutex> lock (mutex);
    cv.wait_for (lock, std::chrono::milliseconds (timeoutMs), [&] { return rev > since; });
    std::vector<std::pair<int64_t, std::string>> out;
    for (auto& e : events)
        if (e.first > since) out.push_back (e);
    return out;
}

int64_t EventLog::latest() const
{
    std::lock_guard<std::mutex> lock (mutex);
    return rev;
}

//==============================================================================
Session::Session (te::Engine& e, const juce::File& dir, EventLog& log)
    : engine (e), projectDir (dir), events (log)
{
    projectDir.createDirectory();
    drumFiles = drumkit::ensureKit (projectDir.getChildFile ("samples/drumkit-basic"));

    const auto editFile = projectDir.getChildFile ("song.tracktionedit");
    edit = te::createEmptyEdit (engine, editFile);
    edit->ensureNumberOfAudioTracks (0);
    for (auto* t : te::getAudioTracks (*edit))     // start with an empty song
        edit->deleteTrack (t);
    edit->getTransport().ensureContextAllocated();
    edit->getUndoManager().clearUndoHistory();

    events.push ("StateChanged", "session", summary());
}

Session::~Session()
{
    if (edit)
        edit->getTransport().stop (false, true);
    edit.reset();
}

//==============================================================================
juce::String Session::trackId (te::Track& t)      { return "t" + t.itemID.toString(); }
juce::String Session::clipId (te::Clip& c)        { return "c" + c.itemID.toString(); }
juce::String Session::instanceId (te::Plugin& p)  { return "p" + p.itemID.toString(); }

te::AudioTrack* Session::track (const juce::String& id)
{
    if (! id.startsWith ("t")) fail ("No track " + id + ". Call getSession for track ids.");
    auto* t = dynamic_cast<te::AudioTrack*> (te::findTrackForID (*edit, te::EditItemID::fromString (id.substring (1))));
    if (t == nullptr) fail ("No track " + id + ". Call getSession for track ids.");
    return t;
}

te::MidiClip* Session::clip (const juce::String& id)
{
    if (! id.startsWith ("c")) fail ("No clip " + id);
    auto* c = dynamic_cast<te::MidiClip*> (te::findClipForID (*edit, te::EditItemID::fromString (id.substring (1))));
    if (c == nullptr) fail ("No clip " + id + ". Call getSession for clip ids.");
    return c;
}

te::Plugin* Session::plugin (const juce::String& id)
{
    if (! id.startsWith ("p")) fail ("No plugin instance " + id);
    auto p = edit->getPluginCache().getPluginFor (te::EditItemID::fromString (id.substring (1)));
    if (p == nullptr || ! p->state.hasProperty (dawPluginId)) fail ("No plugin instance " + id + ". Call getSession for instance ids.");
    return p.get();
}

te::PluginList* Session::pluginListFor (const juce::String& id)
{
    if (id == "master") return &edit->getMasterPluginList();
    return &track (id)->pluginList;
}

double Session::beatsPerBar()
{
    auto& ts = *edit->tempoSequence.getTimeSig (0);
    return ts.numerator.get() * (4.0 / ts.denominator.get());
}

juce::File Session::rendersDir()
{
    auto d = projectDir.getChildFile ("renders");
    d.createDirectory();
    return d;
}

//==============================================================================
te::Plugin::Ptr Session::createBuiltIn (const juce::String& id)
{
    auto& cache = edit->getPluginCache();
    te::Plugin::Ptr p;

    if (id == "4osc" || id == "grand-piano" || id == "strings") p = cache.createNewPlugin (te::FourOscPlugin::xmlTypeName, {});
    else if (id == "drumkit-basic")  p = cache.createNewPlugin (te::SamplerPlugin::xmlTypeName, {});
    else if (id == "eq")             p = cache.createNewPlugin (te::EqualiserPlugin::xmlTypeName, {});
    else if (id == "compressor" || id == "limiter") p = cache.createNewPlugin (te::CompressorPlugin::xmlTypeName, {});
    else if (id == "reverb")         p = cache.createNewPlugin (te::ReverbPlugin::xmlTypeName, {});
    else if (id == "delay")          p = cache.createNewPlugin (te::DelayPlugin::xmlTypeName, {});
    else if (id == "filter")         p = cache.createNewPlugin (te::LowPassPlugin::xmlTypeName, {});
    else if (id == "chorus")         p = cache.createNewPlugin (te::ChorusPlugin::xmlTypeName, {});

    if (p == nullptr) fail ("Unknown pluginId \"" + id + "\". Call listPlugins to see available ids.");
    p->state.setProperty (dawPluginId, id, nullptr);

    if (auto* s = dynamic_cast<te::SamplerPlugin*> (p.get()))
    {
        const auto& pieces = drumkit::pieces();
        for (int i = 0; i < (int) pieces.size(); ++i)
        {
            s->addSound (drumFiles[i].getFullPathName(), pieces[(size_t) i].name, 0.0, 0.0, 0.0f);
            s->setSoundParams (i, pieces[(size_t) i].note, pieces[(size_t) i].note, pieces[(size_t) i].note);
            s->setSoundOpenEnded (i, true);   // drum hits ring out whatever the note length
        }
    }
    return p;
}

void Session::applyPreset (te::Plugin& p, const juce::String& id, const juce::String& preset)
{
    auto* def = findDef (id);
    if (def == nullptr) fail ("Unknown plugin " + id);
    if (preset.isNotEmpty() && ! def->presets.contains (preset))
        fail ("Plugin " + id + " has no preset \"" + preset + "\". Presets: " + presetList (*def));

    const auto name = preset.isNotEmpty() ? preset : def->presets[0];
    p.state.setProperty (dawPreset, name, &edit->getUndoManager());

    if (auto* osc = dynamic_cast<te::FourOscPlugin*> (&p))
    {
        using W = te::Oscillator;   // oscillator waves: none, sine, square, saw, triangle, noise
        auto wave = [&] (int i, W::Waves w, float levelDb = 0.0f)
        {
            osc->oscParams[i]->waveShapeValue = (int) w;
            osc->oscParams[i]->level->setParameter (levelDb, juce::sendNotification);
        };
        for (int i = 0; i < 4; ++i) osc->oscParams[i]->waveShapeValue = (int) W::none;
        osc->filterTypeValue = 1;   // low pass
        osc->voiceModeValue = 2;    // poly

        struct Env { float a, d, s, r, cutoff, res, reverb; };
        auto env = [&] (Env e)
        {
            setReal (p, "ampAttack", e.a);  setReal (p, "ampDecay", e.d);
            setReal (p, "ampSustain", e.s); setReal (p, "ampRelease", e.r);
            setReal (p, "filterFreq", e.cutoff); setReal (p, "filterResonance", e.res);
            osc->reverbOnValue = e.reverb > 0.0f;
            setReal (p, "reverbMix", e.reverb);
            setReal (p, "masterLevel", -6.0f);
        };

        if (name == "Warm Pad")          { wave (0, W::saw); wave (1, W::saw, -3.0f); env ({ 0.6f, 1.0f, 80.0f, 1.5f, 80.0f, 10.0f, 0.3f }); }
        else if (name == "Sub Bass")     { wave (0, W::sine); wave (1, W::triangle, -12.0f); env ({ 0.005f, 0.3f, 90.0f, 0.1f, 70.0f, 0.0f, 0.0f }); }
        else if (name == "Saw Lead")     { wave (0, W::saw); wave (1, W::square, -6.0f); env ({ 0.01f, 0.2f, 80.0f, 0.2f, 105.0f, 25.0f, 0.15f }); }
        else if (name == "Pluck")        { wave (0, W::saw); env ({ 0.002f, 0.25f, 0.0f, 0.2f, 95.0f, 20.0f, 0.15f }); }
        else if (name == "Keys")         { wave (0, W::triangle); wave (1, W::sine, -6.0f); env ({ 0.005f, 0.8f, 30.0f, 0.4f, 90.0f, 5.0f, 0.2f }); }
        else if (name == "Concert")      { wave (0, W::triangle); wave (1, W::sine, -4.0f); env ({ 0.002f, 1.6f, 0.0f, 0.5f, 100.0f, 0.0f, 0.25f }); }
        else if (name == "Soft")         { wave (0, W::sine); wave (1, W::triangle, -8.0f); env ({ 0.01f, 1.4f, 0.0f, 0.6f, 80.0f, 0.0f, 0.3f }); }
        else if (name == "Bright")       { wave (0, W::triangle); wave (1, W::saw, -10.0f); env ({ 0.002f, 1.2f, 0.0f, 0.4f, 115.0f, 5.0f, 0.2f }); }
        else if (name == "Legato" || name == "Warm Section")
                                         { wave (0, W::saw); wave (1, W::saw, -2.0f); env ({ 0.35f, 0.5f, 85.0f, 0.8f, name == "Legato" ? 92.0f : 80.0f, 5.0f, 0.35f }); }
        else if (name == "Pizzicato")    { wave (0, W::saw); env ({ 0.002f, 0.18f, 0.0f, 0.15f, 88.0f, 5.0f, 0.25f }); }
        return;
    }

    if (id == "eq")
    {
        setReal (p, "Low-pass gain", 0.0f); setReal (p, "Mid gain 1", 0.0f); setReal (p, "Mid gain 2", 0.0f); setReal (p, "High-pass gain", 0.0f);
        if (name == "Low Cut")  { setReal (p, "Low-pass freq", 120.0f); setReal (p, "Low-pass gain", -18.0f); }
        if (name == "Presence") { setReal (p, "Mid freq 2", 4000.0f);   setReal (p, "Mid gain 2", 3.0f); }
    }
    else if (id == "compressor")
    {
        const bool punchy = name == "Punchy";
        setReal (p, "threshold", juce::Decibels::decibelsToGain (punchy ? -18.0f : -12.0f));
        setReal (p, "ratio", punchy ? 0.25f : 0.5f);   // 1/ratio: 4:1 and 2:1
        setReal (p, "attack", punchy ? 20.0f : 30.0f);
        setReal (p, "release", punchy ? 80.0f : 150.0f);
    }
    else if (id == "limiter")
    {
        setReal (p, "threshold", juce::Decibels::decibelsToGain (-1.0f));
        setReal (p, "ratio", 0.02f);
        setReal (p, "attack", 0.3f);
        setReal (p, "release", 50.0f);
    }
    else if (id == "reverb")
    {
        const float size = name == "Hall" ? 0.85f : name == "Plate" ? 0.6f : 0.35f;
        setReal (p, "room size", size); setReal (p, "wet level", 0.25f); setReal (p, "dry level", 0.8f); setReal (p, "damping", 0.5f);
    }
    else if (id == "delay")
    {
        if (auto* d = dynamic_cast<te::DelayPlugin*> (&p))
        {
            const double beats = name == "Dotted Eighth" ? 0.75 : 1.0;
            d->lengthMs = juce::roundToInt (beats * 60000.0 / edit->tempoSequence.getTempo (0)->getBpm());
        }
        setReal (p, "mix proportion", 0.25f); setReal (p, "feedback", -8.0f);
    }
    else if (id == "filter")
    {
        if (auto* f = dynamic_cast<te::LowPassPlugin*> (&p))
            f->mode = name == "High Pass" ? "highpass" : "lowpass";
        setReal (p, "frequency", name == "High Pass" ? 200.0f : 4000.0f);
    }
    else if (id == "chorus")
    {
        if (auto* c = dynamic_cast<te::ChorusPlugin*> (&p))
            { c->depthMs = 3.0f; c->width = 0.8f; c->mixProportion = 0.4f; c->speedHz = 0.8f; }
    }
}

te::AutomatableParameter* Session::findParam (te::Plugin& p, const juce::String& name)
{
    const auto id = p.state[dawPluginId].toString();
    juce::String target = name;
    if (auto* def = findDef (id))
        for (auto& [friendly, paramID] : def->params)
            if (friendly.equalsIgnoreCase (name)) target = paramID;

    for (auto* ap : p.getAutomatableParameters())
        if (ap->paramID.equalsIgnoreCase (target) || ap->getParameterName().equalsIgnoreCase (target))
            return ap;
    return nullptr;
}

juce::var Session::paramsOf (te::Plugin& p)
{
    auto out = obj();
    const auto id = p.state[dawPluginId].toString();
    if (auto* chorus = dynamic_cast<te::ChorusPlugin*> (&p))
    {
        out.getDynamicObject()->setProperty ("mix", chorus->mixProportion.get());
        out.getDynamicObject()->setProperty ("depth", chorus->depthMs.get() / 10.0f);
        return out;
    }
    if (auto* def = findDef (id))
        for (auto& [friendly, paramID] : def->params)
            if (auto* ap = findParam (p, friendly))
                out.getDynamicObject()->setProperty (friendly, ap->getCurrentNormalisedValue());
    return out;
}

juce::var Session::pluginInfo (te::Plugin& p)
{
    auto o = obj();
    o.getDynamicObject()->setProperty ("instanceId", instanceId (p));
    o.getDynamicObject()->setProperty ("pluginId", p.state[dawPluginId]);
    o.getDynamicObject()->setProperty ("preset", p.state.getProperty (dawPreset, juce::var()));
    return o;
}

//==============================================================================
juce::var Session::summary()
{
    auto s = obj();
    auto* d = s.getDynamicObject();
    auto& ts = *edit->tempoSequence.getTimeSig (0);
    d->setProperty ("bpm", edit->tempoSequence.getTempo (0)->getBpm());
    d->setProperty ("timeSignature", juce::String (ts.numerator.get()) + "/" + juce::String (ts.denominator.get()));
    d->setProperty ("key", edit->state.getProperty (dawKey, "C major"));
    d->setProperty ("markers", juce::JSON::parse (edit->state.getProperty (dawMarkers, "[]").toString()));

    auto master = obj();
    master.getDynamicObject()->setProperty ("volumeDb", edit->getMasterVolumePlugin()->getVolumeDb());
    juce::Array<juce::var> masterFx;
    for (auto* p : edit->getMasterPluginList())
        if (p->state.hasProperty (dawPluginId)) masterFx.add (pluginInfo (*p));
    master.getDynamicObject()->setProperty ("effects", masterFx);
    d->setProperty ("master", master);

    juce::Array<juce::var> tracks;
    for (auto* t : te::getAudioTracks (*edit))
    {
        auto to = obj();
        auto* td = to.getDynamicObject();
        td->setProperty ("id", trackId (*t));
        td->setProperty ("name", t->getName());
        td->setProperty ("kind", t->state.getProperty (dawKind, "midi"));
        auto* vol = t->getVolumePlugin();
        td->setProperty ("volumeDb", vol ? vol->getVolumeDb() : 0.0f);
        td->setProperty ("pan", vol ? vol->getPan() : 0.0f);
        td->setProperty ("mute", t->isMuted (false));
        td->setProperty ("solo", t->isSolo (false));

        juce::var instrument;
        juce::Array<juce::var> fx;
        for (auto* p : t->pluginList)
        {
            if (! p->state.hasProperty (dawPluginId)) continue;
            if (p->isSynth()) instrument = pluginInfo (*p);
            else fx.add (pluginInfo (*p));
        }
        td->setProperty ("instrument", instrument);
        td->setProperty ("effects", fx);

        juce::Array<juce::var> clips;
        for (auto* c : t->getClips())
            if (auto* mc = dynamic_cast<te::MidiClip*> (c))
            {
                auto co = obj();
                auto* cd = co.getDynamicObject();
                cd->setProperty ("id", clipId (*mc));
                cd->setProperty ("name", mc->getName());
                cd->setProperty ("startBeat", mc->getStartBeat().inBeats());
                cd->setProperty ("lengthBeats", mc->getLengthInBeats().inBeats());
                cd->setProperty ("noteCount", mc->getSequence().getNumNotes());
                clips.add (co);
            }
        td->setProperty ("clips", clips);
        tracks.add (to);
    }
    d->setProperty ("tracks", tracks);
    return s;
}

//==============================================================================
juce::var Session::run (const juce::String& name, const juce::var& p, const juce::String& undoGroup)
{
    try
    {
        return dispatch (name, p, undoGroup);
    }
    catch (...)
    {
        // a failed command leaves no empty undo group behind
        if (! history.empty() && history.back().commands.isEmpty())
        {
            history.pop_back();
            currentGroup = {};
        }
        throw;
    }
}

juce::var Session::dispatch (const juce::String& name, const juce::var& p, const juce::String& undoGroup)
{
    static const juce::StringArray mutating {
        "setTempo", "setTimeSignature", "setKey", "setMarkers", "addTrack", "removeTrack", "setTrackProps",
        "loadInstrument", "addEffect", "loadPreset", "setPluginParam", "setAutomation", "addMidiClip",
        "writeNotes", "deleteClip", "quantize", "humanize", "swing" };

    auto& um = edit->getUndoManager();
    const bool isMutating = mutating.contains (name);

    if (isMutating)
    {
        const auto group = undoGroup.isNotEmpty() ? undoGroup : juce::String ("g-") + juce::String (juce::Time::currentTimeMillis());
        if (group != currentGroup || history.empty())
        {
            um.beginNewTransaction (group);
            currentGroup = group;
            history.push_back ({ group, {} });
        }
    }

    // A failed command (or a render) can leave a stray auto-named transaction above the group; drop those first.
    const auto undoGroupTransaction = [&] (const juce::String& id)
    {
        while (um.canUndo() && um.getUndoDescription() != id
               && std::none_of (history.begin(), history.end(), [&] (const auto& h) { return h.id == um.getUndoDescription(); }))
            um.undo();
        um.undo();
    };

    juce::var result;

    if (name == "getSession")          result = summary();
    else if (name == "getNotes")
    {
        auto* c = clip (str (p, "clipId"));
        juce::Array<juce::var> notes;
        for (auto* n : c->getSequence().getNotes())
        {
            auto o = obj(); auto* d = o.getDynamicObject();
            d->setProperty ("pitch", n->getNoteNumber());
            d->setProperty ("start", n->getStartBeat().inBeats());
            d->setProperty ("length", n->getLengthBeats().inBeats());
            d->setProperty ("velocity", n->getVelocity());
            notes.add (o);
        }
        result = with (with (obj(), "clipId", str (p, "clipId")), "notes", notes);
    }
    else if (name == "listPlugins")
    {
        juce::Array<juce::var> list;
        for (auto& def : catalog())
        {
            if (has (p, "type") && str (p, "type") != def.type) continue;
            if (has (p, "role") && ! def.roles.contains (str (p, "role"))) continue;
            auto o = obj(); auto* d = o.getDynamicObject();
            d->setProperty ("id", def.id); d->setProperty ("name", def.name); d->setProperty ("type", def.type);
            juce::Array<juce::var> roles, presets, params;
            for (auto& r : def.roles) roles.add (r);
            for (auto& pr : def.presets) presets.add (pr);
            for (auto& [friendly, _] : def.params) params.add (friendly);
            if (juce::String (def.id) == "chorus") { params.add ("mix"); params.add ("depth"); }
            d->setProperty ("roles", roles); d->setProperty ("presets", presets); d->setProperty ("params", params);
            list.add (o);
        }
        result = list;
    }
    else if (name == "listPluginParams")
    {
        auto* pl = plugin (str (p, "instanceId"));
        result = with (with (with (obj(), "instanceId", instanceId (*pl)), "pluginId", pl->state[dawPluginId]), "params", paramsOf (*pl));
    }
    else if (name == "getSpectrum")    result = with (obj(), "note", "Spectrum analysis is not in the prototype audio host yet.");
    else if (name == "getLoudness")
    {
        juce::Array<juce::var> tracks;
        for (auto* t : te::getAudioTracks (*edit))
            tracks.add (with (with (with (obj(), "id", trackId (*t)), "name", t->getName()), "volumeDb", t->getVolumePlugin() ? t->getVolumePlugin()->getVolumeDb() : 0.0f));
        result = with (with (obj(), "note", "Peak metering arrives later; showing fader levels."), "tracks", tracks);
    }
    else if (name == "getHistory")
    {
        juce::Array<juce::var> list;
        for (auto& g : history)
        {
            juce::Array<juce::var> cmds;
            for (auto& c : g.commands) cmds.add (c);
            list.add (with (with (obj(), "id", g.id), "commands", cmds));
        }
        result = list;
    }
    else if (name == "proposeSongPlans")
        result = with (with (obj(), "shown", p["plans"].size()), "status", "Shown to the user as cards. Wait for the user to pick one.");
    else if (name == "proposeChanges")
        result = with (obj(), "status", "Shown to the user. Nothing is changed until the user presses Apply.");

    // ---- song ----
    else if (name == "setTempo")
    {
        edit->tempoSequence.getTempo (0)->setBpm ((double) p["bpm"]);
        result = okResult();
    }
    else if (name == "setTimeSignature")
    {
        edit->tempoSequence.getTimeSig (0)->setStringTimeSig (str (p, "numerator") + "/" + str (p, "denominator"));
        result = okResult();
    }
    else if (name == "setKey")
    {
        edit->state.setProperty (dawKey, str (p, "root") + " " + str (p, "scale"), &um);
        result = okResult();
    }
    else if (name == "setMarkers")
    {
        edit->state.setProperty (dawMarkers, juce::JSON::toString (p["sections"], true), &um);
        result = okResult();
    }

    // ---- tracks ----
    else if (name == "addTrack")
    {
        auto t = edit->insertNewAudioTrack (te::TrackInsertPoint::getEndOfTracks (*edit), nullptr);
        if (t == nullptr) fail ("Could not add a track");
        t->setName (str (p, "name"));
        t->state.setProperty (dawKind, str (p, "kind"), &um);
        if (has (p, "color")) t->state.setProperty (dawColor, str (p, "color"), &um);
        result = with (obj(), "trackId", trackId (*t));
    }
    else if (name == "removeTrack")
    {
        auto* t = track (str (p, "trackId"));
        edit->deleteTrack (t);
        result = okResult();
    }
    else if (name == "setTrackProps")    result = cmdSetTrackProps (p);

    // ---- plugins ----
    else if (name == "loadInstrument")   result = cmdLoadInstrument (p);
    else if (name == "addEffect")        result = cmdAddEffect (p);
    else if (name == "loadPreset")
    {
        auto* pl = plugin (str (p, "instanceId"));
        applyPreset (*pl, pl->state[dawPluginId].toString(), str (p, "preset"));
        result = okResult();
    }
    else if (name == "setPluginParam")
    {
        auto* pl = plugin (str (p, "instanceId"));
        const auto param = str (p, "param");
        const float v = juce::jlimit (0.0f, 1.0f, (float) (double) p["value"]);
        if (auto* chorus = dynamic_cast<te::ChorusPlugin*> (pl))
        {
            if (param.equalsIgnoreCase ("mix"))        chorus->mixProportion = v;
            else if (param.equalsIgnoreCase ("depth")) chorus->depthMs = v * 10.0f;
            else fail ("No param \"" + param + "\". Params: mix, depth");
        }
        else if (auto* ap = findParam (*pl, param))
            ap->setNormalisedParameter (v, juce::sendNotification);
        else
        {
            juce::StringArray names;
            if (auto* def = findDef (pl->state[dawPluginId].toString()))
                for (auto& [friendly, _] : def->params) names.add (friendly);
            fail ("No param \"" + param + "\". Params: " + (names.isEmpty() ? juce::String ("none (use setTrackProps for volume)") : names.joinIntoString (", ")));
        }
        result = okResult();
    }
    else if (name == "setAutomation")    result = cmdSetAutomation (p);

    // ---- clips and notes ----
    else if (name == "addMidiClip")
    {
        auto* t = track (str (p, "trackId"));
        if (t->state.getProperty (dawKind, "midi").toString() != "midi") fail ("MIDI clips need a MIDI track");
        const auto start = edit->tempoSequence.toTime (te::BeatPosition::fromBeats ((double) p["startBeat"]));
        const auto end   = edit->tempoSequence.toTime (te::BeatPosition::fromBeats ((double) p["startBeat"] + (double) p["lengthBeats"]));
        auto c = t->insertMIDIClip (has (p, "name") ? str (p, "name") : juce::String ("Clip"), te::TimeRange (start, end), nullptr);
        if (c == nullptr) fail ("Could not add the clip");
        result = with (obj(), "clipId", clipId (*c));
    }
    else if (name == "writeNotes")       result = cmdWriteNotes (p);
    else if (name == "deleteClip")
    {
        auto* c = clip (str (p, "clipId"));
        c->removeFromParent();
        result = okResult();
    }
    else if (name == "quantize" || name == "humanize" || name == "swing")
        result = cmdEditNotes (name, p);

    // ---- history, transport, export ----
    else if (name == "undo")
    {
        if (history.empty()) result = with (obj(), "undone", juce::var());
        else
        {
            const auto id = history.back().id;
            undoGroupTransaction (id);
            history.pop_back();
            currentGroup = {};
            result = with (obj(), "undone", id);
        }
    }
    else if (name == "revertGroup")
    {
        const auto id = str (p, "groupId");
        if (history.empty() || history.back().id != id)
            fail ("The prototype can only revert the most recent group (" + (history.empty() ? juce::String ("none") : history.back().id) + "). Use undo.");
        undoGroupTransaction (id);
        history.pop_back();
        currentGroup = {};
        result = with (obj(), "reverted", id);
    }
    else if (name == "transport")
    {
        auto& tr = edit->getTransport();
        const auto action = str (p, "action");
        if (action == "play")       { tr.setPosition (te::TimePosition()); tr.play (false); }
        else if (action == "stop")  tr.stop (false, false);
        else if (action == "record") fail ("Recording is not in the prototype yet.");
        events.push ("TransportChanged", "transport", action);
        result = okResult();
    }
    else if (name == "render")           result = cmdRender (p);
    else if (name == "exportMidi")       result = cmdExportMidi (p);
    else if (name == "exportChordSheet") fail ("exportChordSheet is not in the prototype audio host yet.");
    else fail ("Unknown command " + name);

    if (isMutating)
        history.back().commands.add (name);   // only commands that succeeded

    if (isMutating || name == "undo" || name == "revertGroup")
    {
        edit->getTransport().ensureContextAllocated();
        events.push ("StateChanged", "session", summary());
    }
    return result;
}

//==============================================================================
juce::var Session::cmdSetTrackProps (const juce::var& p)
{
    const auto id = str (p, "trackId");
    te::VolumeAndPanPlugin* vol = nullptr;
    te::AudioTrack* t = nullptr;

    if (id == "master") vol = edit->getMasterVolumePlugin().get();
    else { t = track (id); vol = t->getVolumePlugin(); }

    if (vol != nullptr)
    {
        if (has (p, "volumeDb")) vol->setVolumeDb ((float) (double) p["volumeDb"]);
        if (has (p, "pan"))      vol->setPan ((float) (double) p["pan"]);
    }
    if (t != nullptr)
    {
        if (has (p, "mute")) t->setMute ((bool) p["mute"]);
        if (has (p, "solo")) t->setSolo ((bool) p["solo"]);
        if (has (p, "name")) t->setName (str (p, "name"));
    }
    return okResult();
}

juce::var Session::cmdLoadInstrument (const juce::var& p)
{
    auto* t = track (str (p, "trackId"));
    if (t->state.getProperty (dawKind, "midi").toString() != "midi") fail ("Instruments can only be loaded on MIDI tracks");
    const auto id = str (p, "pluginId");
    auto* def = findDef (id);
    if (def == nullptr || juce::String (def->type) != "instrument") fail ("\"" + id + "\" is not an instrument plugin. Call listPlugins with type instrument.");
    if (has (p, "preset") && ! def->presets.contains (str (p, "preset")))
        fail ("Plugin " + id + " has no preset \"" + str (p, "preset") + "\". Presets: " + presetList (*def));

    // replace any existing instrument
    for (auto* existing : t->pluginList.getPlugins())
        if (existing->isSynth() && existing->state.hasProperty (dawPluginId))
            existing->deleteFromParent();

    auto plug = createBuiltIn (id);
    t->pluginList.insertPlugin (plug, 0, nullptr);
    applyPreset (*plug, id, str (p, "preset"));
    return with (obj(), "instanceId", instanceId (*plug));
}

juce::var Session::cmdAddEffect (const juce::var& p)
{
    const auto tid = str (p, "trackId");
    auto* list = pluginListFor (tid);
    const auto id = str (p, "pluginId");
    auto* def = findDef (id);
    if (def == nullptr || juce::String (def->type) != "effect") fail ("\"" + id + "\" is not an effect plugin. Call listPlugins with type effect.");
    if (has (p, "preset") && ! def->presets.contains (str (p, "preset")))
        fail ("Plugin " + id + " has no preset \"" + str (p, "preset") + "\". Presets: " + presetList (*def));

    auto plug = createBuiltIn (id);

    // insert before the track's volume/meter plugins so effects sit pre-fader
    int index = list->size();
    for (int i = 0; i < list->size(); ++i)
        if (dynamic_cast<te::VolumeAndPanPlugin*> ((*list)[i]) != nullptr || dynamic_cast<te::LevelMeterPlugin*> ((*list)[i]) != nullptr)
            { index = i; break; }
    if (tid == "master") index = list->size();

    list->insertPlugin (plug, index, nullptr);
    applyPreset (*plug, id, str (p, "preset"));
    return with (obj(), "instanceId", instanceId (*plug));
}

juce::var Session::cmdSetAutomation (const juce::var& p)
{
    auto* pl = plugin (str (p, "instanceId"));
    auto* ap = findParam (*pl, str (p, "param"));
    if (ap == nullptr) fail ("No automatable param \"" + str (p, "param") + "\" on " + str (p, "instanceId") + ". Call listPluginParams.");

    auto& um = edit->getUndoManager();
    auto& curve = ap->getCurve();
    curve.clear (&um);
    const auto range = ap->getValueRange();
    if (auto* points = p["points"].getArray())
        for (auto& pt : *points)
        {
            const auto t = edit->tempoSequence.toTime (te::BeatPosition::fromBeats ((double) pt["beat"]));
            const float norm = juce::jlimit (0.0f, 1.0f, (float) (double) pt["value"]);
            curve.addPoint (t, range.getStart() + norm * (range.getEnd() - range.getStart()), 0.0f, &um);
        }
    return okResult();
}

juce::var Session::cmdWriteNotes (const juce::var& p)
{
    auto* c = clip (str (p, "clipId"));
    auto& um = edit->getUndoManager();
    auto& seq = c->getSequence();
    const double len = c->getLengthInBeats().inBeats();

    auto* notes = p["notes"].getArray();
    if (notes == nullptr) fail ("notes must be an array");
    for (auto& n : *notes)
        if ((double) n["start"] >= len)
            fail ("Note at start " + n["start"].toString() + " is outside the clip (length " + juce::String (len) + " beats). Starts are relative to the clip.");

    if ((bool) p["replace"]) seq.clear (&um);
    for (auto& n : *notes)
        seq.addNote ((int) n["pitch"], te::BeatPosition::fromBeats ((double) n["start"]),
                     te::BeatDuration::fromBeats ((double) n["length"]), (int) n["velocity"], 0, &um);

    return with (obj(), "count", seq.getNumNotes());
}

juce::var Session::cmdEditNotes (const juce::String& name, const juce::var& p)
{
    auto* c = clip (str (p, "clipId"));
    auto& um = edit->getUndoManager();
    const double bpm = edit->tempoSequence.getTempo (0)->getBpm();
    juce::Random rnd (7);

    for (auto* n : c->getSequence().getNotes())
    {
        double start = n->getStartBeat().inBeats();
        int vel = n->getVelocity();

        if (name == "quantize")
        {
            const double grid = p["grid"], strength = has (p, "strength") ? (double) p["strength"] : 1.0;
            start += (std::round (start / grid) * grid - start) * strength;
        }
        else if (name == "humanize")
        {
            const double maxBeats = ((double) p["timingMs"] / 1000.0) * (bpm / 60.0);
            start = std::max (0.0, start + (rnd.nextDouble() * 2.0 - 1.0) * maxBeats);
            vel = juce::jlimit (1, 127, vel + juce::roundToInt ((rnd.nextDouble() * 2.0 - 1.0) * (double) p["velocity"]));
        }
        else if (name == "swing")
        {
            const double g = has (p, "grid") ? (double) p["grid"] : 0.5;
            const double pos = start / g;
            if (std::abs (pos - std::round (pos)) < 1e-6 && ((int) std::round (pos)) % 2 == 1)
                start += g * (double) p["amount"] * 0.5;
        }

        n->setStartAndLength (te::BeatPosition::fromBeats (start), n->getLengthBeats(), &um);
        n->setVelocity (vel, &um);
    }
    return okResult();
}

juce::var Session::cmdRender (const juce::var& p)
{
    if (str (p, "format") == "mp3") fail ("The prototype renders WAV only. Use format wav.");
    juce::WavAudioFormat wav;
    juce::Array<juce::var> files;

    const auto length = edit->getLength();
    if (length <= te::TimeDuration()) fail ("Nothing to render: the song is empty.");

    auto renderOne = [&] (const juce::File& dest, juce::BigInteger tracks, bool masterFx)
    {
        te::Renderer::Parameters r (*edit);
        r.destFile = dest;
        r.audioFormat = &wav;
        r.time = te::TimeRange (te::TimePosition(), length + te::TimeDuration::fromSeconds (2.0));
        r.tracksToDo = tracks;
        r.useMasterPlugins = masterFx;
        r.checkNodesForAudio = false;
        dest.deleteFile();
        auto out = te::Renderer::renderToFile ("render", r);
        if (! out.existsAsFile()) fail ("Render failed for " + dest.getFileName());
        files.add (out.getFullPathName());
    };

    auto tracks = te::getAudioTracks (*edit);
    if ((bool) p["stems"])
    {
        for (auto* t : tracks)
        {
            juce::BigInteger bits;
            bits.setBit (t->getIndexInEditTrackList());
            renderOne (rendersDir().getChildFile (juce::File::createLegalFileName (t->getName()) + ".wav"), bits, false);
        }
    }
    else
    {
        juce::Array<te::Track*> all;
        for (auto* t : tracks) all.add (t);
        renderOne (rendersDir().getChildFile ("mix.wav"), te::toBitSet (all), true);
    }
    return with (obj(), "files", files);
}

juce::var Session::cmdExportMidi (const juce::var& p)
{
    juce::Array<juce::var> files;
    auto& tempo = edit->tempoSequence;
    const double bpm = tempo.getTempo (0)->getBpm();
    constexpr int ppq = 960;

    auto trackSeq = [&] (te::AudioTrack& t, int channel)
    {
        juce::MidiMessageSequence seq;
        for (auto* c : t.getClips())
            if (auto* mc = dynamic_cast<te::MidiClip*> (c))
            {
                const double offset = mc->getStartBeat().inBeats();
                for (auto* n : mc->getSequence().getNotes())
                {
                    const double on = (offset + n->getStartBeat().inBeats()) * ppq;
                    const double off = on + n->getLengthBeats().inBeats() * ppq;
                    seq.addEvent (juce::MidiMessage::noteOn (channel, n->getNoteNumber(), (juce::uint8) n->getVelocity()), on);
                    seq.addEvent (juce::MidiMessage::noteOff (channel, n->getNoteNumber()), off);
                }
            }
        seq.updateMatchedPairs();
        return seq;
    };

    auto header = [&]
    {
        juce::MidiMessageSequence h;
        h.addEvent (juce::MidiMessage::tempoMetaEvent (juce::roundToInt (60000000.0 / bpm)), 0);
        auto& ts = *tempo.getTimeSig (0);
        h.addEvent (juce::MidiMessage::timeSignatureMetaEvent (ts.numerator.get(), ts.denominator.get()), 0);
        return h;
    };

    auto write = [&] (const juce::File& f, juce::MidiFile& mf)
    {
        f.deleteFile();
        juce::FileOutputStream out (f);
        if (! out.openedOk() || ! mf.writeTo (out)) fail ("Could not write " + f.getFullPathName());
        files.add (f.getFullPathName());
    };

    auto tracks = te::getAudioTracks (*edit);
    if ((bool) p["perTrack"])
    {
        for (auto* t : tracks)
        {
            if (t->state.getProperty (dawKind, "midi").toString() != "midi") continue;
            juce::MidiFile mf; mf.setTicksPerQuarterNote (ppq);
            mf.addTrack (header());
            mf.addTrack (trackSeq (*t, 1));
            write (rendersDir().getChildFile (juce::File::createLegalFileName (t->getName()) + ".mid"), mf);
        }
    }
    else
    {
        juce::MidiFile mf; mf.setTicksPerQuarterNote (ppq);
        mf.addTrack (header());
        int ch = 1;
        for (auto* t : tracks)
            if (t->state.getProperty (dawKind, "midi").toString() == "midi")
                mf.addTrack (trackSeq (*t, ch = (ch % 16) + 1));
        write (rendersDir().getChildFile ("song.mid"), mf);
    }
    return with (obj(), "files", files);
}
