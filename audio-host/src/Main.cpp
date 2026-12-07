// P1 audio host: headless Tracktion Engine app that runs DAW commands for the brain.
//
//   audio-host --port 7801 --token dev --project <folder>
//
// 1. starts JUCE (message loop, no window) and Tracktion Engine (audio device opens automatically)
// 2. opens a Session: an empty song in <project>/song.tracktionedit plus a generated drum kit
// 3. serves /health, /command and /events on 127.0.0.1 (see HttpServer.h)
// 4. prints "READY <port>" so the brain / Tauri know it is up, then runs until Ctrl+C

#include <juce_events/juce_events.h>
#include "Session.h"
#include "HttpServer.h"

#include <csignal>
#include <iostream>

namespace
{
    struct Options
    {
        int port = 7801;
        juce::String token = "dev";
        juce::File project = juce::File::getSpecialLocation (juce::File::userDocumentsDirectory).getChildFile ("AI DAW/Untitled");
    };

    Options parseArgs (int argc, char* argv[])
    {
        Options o;
        for (int i = 1; i + 1 < argc; ++i)
        {
            const juce::String arg (argv[i]);
            if (arg == "--port")         o.port    = juce::String (argv[++i]).getIntValue();
            else if (arg == "--token")   o.token   = argv[++i];
            else if (arg == "--project") o.project = juce::File::getCurrentWorkingDirectory().getChildFile (argv[++i]);
        }
        if (auto env = juce::SystemStats::getEnvironmentVariable ("AUDIO_HOST_TOKEN", {}); env.isNotEmpty())
            o.token = env;
        return o;
    }

    // Tracktion asks the UI to run long jobs (like renders) "with a progress bar".
    // We have no window, so run them right here and print messages to the log.
    struct HeadlessUI : te::UIBehaviour
    {
        void runTaskWithProgressBar (te::ThreadPoolJobWithProgress& t) override
        {
            while (t.runJob() == juce::ThreadPoolJob::jobNeedsRunningAgain) {}
        }
        void showWarningMessage (const juce::String& m) override  { std::cerr << "audio-host warning: " << m << std::endl; }
        void showInfoMessage (const juce::String& m) override     { std::cout << "audio-host: " << m << std::endl; }
    };

    void onSignal (int)
    {
        if (auto* mm = juce::MessageManager::getInstanceWithoutCreating())
            mm->stopDispatchLoop();
    }
}

int main (int argc, char* argv[])
{
    const auto options = parseArgs (argc, argv);

    juce::ScopedJuceInitialiser_GUI juceInit;   // message manager without any window
    {
        te::Engine engine { "audio-host", std::make_unique<HeadlessUI>(), nullptr };
        EventLog events;
        Session session (engine, options.project, events);
        HttpServer server (session, events, options.token);

        if (! server.start (options.port))
        {
            std::cerr << "audio-host: port " << options.port << " is already in use" << std::endl;
            return 1;
        }

        auto& dm = engine.getDeviceManager().deviceManager;
        auto* device = dm.getCurrentAudioDevice();
        std::cout << "audio-host: project " << options.project.getFullPathName() << std::endl;
        std::cout << "audio-host: audio output " << (device ? device->getName() : juce::String ("none (render still works)")) << std::endl;
        std::cout << "READY " << options.port << std::endl;

        std::signal (SIGINT, onSignal);
        std::signal (SIGTERM, onSignal);
        juce::MessageManager::getInstance()->runDispatchLoop();

        server.stop();
    }
    std::cout << "audio-host: stopped" << std::endl;
    return 0;
}
