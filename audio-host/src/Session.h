// Session: owns the Tracktion Edit (the song) and runs catalog commands on it.
// Every public call must happen on the JUCE message thread (HttpServer takes care of that).

#pragma once

#include <tracktion_engine/tracktion_engine.h>
#include <functional>
#include <mutex>
#include <condition_variable>
#include <deque>

namespace te = tracktion;

/** Thread-safe list of EngineEvents with a rising rev. Read by the SSE endpoint. */
class EventLog
{
public:
    /** Adds an event; value is any JSON var. Returns its rev. */
    int64_t push (const juce::String& type, const juce::String& path, const juce::var& value);

    /** Waits up to timeoutMs for events with rev > since; returns them as JSON strings. */
    std::vector<std::pair<int64_t, std::string>> waitSince (int64_t since, int timeoutMs);

    int64_t latest() const;

private:
    mutable std::mutex mutex;
    std::condition_variable cv;
    std::deque<std::pair<int64_t, std::string>> events;   // keeps the last 500
    int64_t rev = 0;
};

class Session
{
public:
    Session (te::Engine&, const juce::File& projectDir, EventLog&);
    ~Session();

    /** Runs one command. Returns the JSON result, or throws std::runtime_error with a message for the agent. */
    juce::var run (const juce::String& name, const juce::var& params, const juce::String& undoGroup);

    juce::var summary();

private:
    te::Engine& engine;
    juce::File projectDir;
    EventLog& events;
    std::unique_ptr<te::Edit> edit;
    juce::Array<juce::File> drumFiles;

    struct Group { juce::String id; juce::StringArray commands; };
    std::vector<Group> history;
    juce::String currentGroup;

    juce::var dispatch (const juce::String& name, const juce::var& params, const juce::String& undoGroup);

    // lookups
    te::AudioTrack* track (const juce::String& id);
    te::MidiClip* clip (const juce::String& id);
    te::Plugin* plugin (const juce::String& instanceId);
    te::PluginList* pluginListFor (const juce::String& trackId);

    static juce::String trackId (te::Track&);
    static juce::String clipId (te::Clip&);
    static juce::String instanceId (te::Plugin&);

    // plugins
    te::Plugin::Ptr createBuiltIn (const juce::String& pluginId);
    void applyPreset (te::Plugin&, const juce::String& pluginId, const juce::String& preset);
    te::AutomatableParameter* findParam (te::Plugin&, const juce::String& name);
    juce::var paramsOf (te::Plugin&);
    juce::var pluginInfo (te::Plugin&);

    // commands that need more than a few lines
    juce::var cmdWriteNotes (const juce::var&);
    juce::var cmdEditNotes (const juce::String& name, const juce::var&);
    juce::var cmdRender (const juce::var&);
    juce::var cmdExportMidi (const juce::var&);
    juce::var cmdSetAutomation (const juce::var&);
    juce::var cmdLoadInstrument (const juce::var&);
    juce::var cmdAddEffect (const juce::var&);
    juce::var cmdSetTrackProps (const juce::var&);

    double beatsPerBar();
    juce::File rendersDir();
};
