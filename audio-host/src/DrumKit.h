// Generates a small drum kit as WAV files the first time the host runs,
// so drums work out of the box with no sample library installed.
// Sounds are simple synthesis (sine + noise with envelopes): good enough to hear grooves.

#pragma once

#include <juce_audio_formats/juce_audio_formats.h>
#include <cmath>
#include <vector>

namespace drumkit
{
    struct Piece
    {
        const char* name;
        int note;          // General MIDI drum note
    };

    // Note numbers follow General MIDI so the agent's drum patterns map correctly.
    inline const std::vector<Piece>& pieces()
    {
        static const std::vector<Piece> p {
            { "kick", 36 }, { "rim", 37 }, { "snare", 38 }, { "clap", 39 }, { "snare2", 40 },
            { "tom-low", 41 }, { "hat-closed", 42 }, { "tom-low2", 43 }, { "hat-pedal", 44 }, { "tom-mid", 45 },
            { "hat-open", 46 }, { "tom-mid2", 47 }, { "tom-high", 48 }, { "crash", 49 }, { "tom-high2", 50 }, { "ride", 51 }
        };
        return p;
    }

    inline float noise (juce::Random& r) { return r.nextFloat() * 2.0f - 1.0f; }

    inline juce::AudioBuffer<float> synth (const juce::String& name, double sr)
    {
        juce::Random rnd (name.hashCode());
        const auto lenSec = name.startsWith ("crash") || name.startsWith ("ride") ? 1.6
                          : name.startsWith ("hat-open") ? 0.5
                          : name.startsWith ("tom") ? 0.5
                          : name.startsWith ("kick") ? 0.45 : 0.25;
        const int n = (int) (lenSec * sr);
        juce::AudioBuffer<float> b (1, n);
        auto* d = b.getWritePointer (0);
        double phase = 0.0;
        float lp = 0.0f, hpPrev = 0.0f, hpOut = 0.0f;

        for (int i = 0; i < n; ++i)
        {
            const double t = i / sr;
            float s = 0.0f;

            if (name == "kick")
            {
                const double f = 45.0 + 110.0 * std::exp (-t * 28.0);
                phase += juce::MathConstants<double>::twoPi * f / sr;
                s = (float) std::sin (phase) * (float) std::exp (-t * 7.0);
                s += noise (rnd) * 0.15f * (float) std::exp (-t * 120.0);   // click
            }
            else if (name.startsWith ("snare") || name == "rim" || name == "clap")
            {
                const double f = name == "rim" ? 420.0 : 190.0;
                phase += juce::MathConstants<double>::twoPi * f / sr;
                const float body = (float) std::sin (phase) * (float) std::exp (-t * 25.0);
                float nz = noise (rnd);
                if (name == "clap")
                {
                    const double burst = std::fmod (t, 0.011) < 0.006 && t < 0.035 ? 1.0 : 0.0;
                    s = nz * (float) (std::exp (-t * 18.0) * 0.6 + burst * 0.5);
                }
                else
                {
                    s = body * (name == "rim" ? 0.8f : 0.5f) + nz * 0.55f * (float) std::exp (-t * (name == "rim" ? 60.0 : 18.0));
                }
            }
            else if (name.startsWith ("hat") || name == "crash" || name == "ride")
            {
                // high-passed noise
                const float nz = noise (rnd);
                hpOut = 0.92f * (hpOut + nz - hpPrev);
                hpPrev = nz;
                const double decay = name == "hat-closed" ? 55.0 : name == "hat-pedal" ? 40.0
                                   : name == "hat-open" ? 9.0 : name == "ride" ? 3.5 : 2.6;
                s = hpOut * 0.5f * (float) std::exp (-t * decay);
            }
            else if (name.startsWith ("tom"))
            {
                const double base = name.startsWith ("tom-low") ? 90.0 : name.startsWith ("tom-mid") ? 130.0 : 180.0;
                const double f = base + 60.0 * std::exp (-t * 15.0);
                phase += juce::MathConstants<double>::twoPi * f / sr;
                s = (float) std::sin (phase) * (float) std::exp (-t * 9.0);
            }

            lp += 0.6f * (s - lp);     // gentle smoothing
            d[i] = juce::jlimit (-1.0f, 1.0f, lp * 0.9f);
        }
        return b;
    }

    /** Writes any missing kit files into dir and returns them in pieces() order. */
    inline juce::Array<juce::File> ensureKit (const juce::File& dir)
    {
        dir.createDirectory();
        juce::WavAudioFormat wav;
        juce::Array<juce::File> files;
        const double sr = 44100.0;

        for (auto& p : pieces())
        {
            auto f = dir.getChildFile (juce::String (p.name) + ".wav");
            files.add (f);
            if (f.existsAsFile())
                continue;

            auto buffer = synth (p.name, sr);
            if (auto out = std::unique_ptr<juce::OutputStream> (f.createOutputStream()))
            {
                auto opts = juce::AudioFormatWriterOptions().withSampleRate (sr).withNumChannels (1).withBitsPerSample (16);
                if (auto writer = wav.createWriterFor (out, opts))
                    writer->writeFromAudioSampleBuffer (buffer, 0, buffer.getNumSamples());
            }
        }
        return files;
    }
}
