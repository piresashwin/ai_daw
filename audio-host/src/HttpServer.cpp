#include "HttpServer.h"

#if defined (_WIN32)
 #ifndef NOMINMAX
  #define NOMINMAX
 #endif
 #ifndef WIN32_LEAN_AND_MEAN
  #define WIN32_LEAN_AND_MEAN
 #endif
#endif
#include "httplib.h"
#include <future>

namespace
{
    // Runs fn on the JUCE message thread and waits for its result (Tracktion must be used there).
    template <typename Fn>
    auto onMessageThread (Fn&& fn) -> decltype (fn())
    {
        using R = decltype (fn());
        auto promise = std::make_shared<std::promise<R>>();
        auto future = promise->get_future();
        juce::MessageManager::callAsync ([promise, fn = std::forward<Fn> (fn)]() mutable
        {
            try { promise->set_value (fn()); }
            catch (...) { promise->set_exception (std::current_exception()); }
        });
        if (future.wait_for (std::chrono::seconds (120)) != std::future_status::ready)
            throw std::runtime_error ("The audio host is busy (timed out).");
        return future.get();
    }

    std::string reply (const juce::var& id, bool ok, const juce::var& resultOrError)
    {
        auto o = juce::var (new juce::DynamicObject());
        o.getDynamicObject()->setProperty ("id", id);
        o.getDynamicObject()->setProperty ("ok", ok);
        o.getDynamicObject()->setProperty (ok ? "result" : "error", resultOrError);
        return juce::JSON::toString (o, true).toStdString();
    }
}

HttpServer::HttpServer (Session& s, EventLog& e, juce::String t)
    : session (s), events (e), token ("Bearer " + t.toStdString()), server (std::make_unique<httplib::Server>())
{
    server->set_pre_routing_handler ([this] (const httplib::Request& req, httplib::Response& res)
    {
        if (req.get_header_value ("Authorization") != token)
        {
            res.status = 401;
            res.set_content (R"({"ok":false,"error":"bad token"})", "application/json");
            return httplib::Server::HandlerResponse::Handled;
        }
        return httplib::Server::HandlerResponse::Unhandled;
    });

    server->Get ("/health", [this] (const httplib::Request&, httplib::Response& res)
    {
        res.set_content ("{\"ok\":true,\"rev\":" + std::to_string (events.latest()) + "}", "application/json");
    });

    server->Post ("/command", [this] (const httplib::Request& req, httplib::Response& res)
    {
        const auto body = juce::JSON::parse (juce::String::fromUTF8 (req.body.data(), (int) req.body.size()));
        const auto id = body["id"];
        const auto name = body["name"].toString();
        const auto params = body.hasProperty ("params") ? body["params"] : juce::var (new juce::DynamicObject());
        const auto group = body["undoGroup"].toString();

        try
        {
            auto result = onMessageThread ([&, name, params, group] { return session.run (name, params, group); });
            res.set_content (reply (id, true, result), "application/json");
        }
        catch (const std::exception& e)
        {
            res.set_content (reply (id, false, juce::String (e.what())), "application/json");
        }
    });

    server->Get ("/events", [this] (const httplib::Request& req, httplib::Response& res)
    {
        int64_t since = req.has_param ("since") ? std::stoll (req.get_param_value ("since")) : 0;
        res.set_header ("Cache-Control", "no-cache");
        res.set_chunked_content_provider ("text/event-stream",
            [this, since] (size_t, httplib::DataSink& sink) mutable
            {
                if (stopping) return false;
                auto batch = events.waitSince (since, 5000);
                if (batch.empty())
                {
                    const std::string ping = ": ping\n\n";   // keeps the connection alive
                    return sink.write (ping.data(), ping.size());
                }
                for (auto& [rev, json] : batch)
                {
                    const auto chunk = "id: " + std::to_string (rev) + "\ndata: " + json + "\n\n";
                    if (! sink.write (chunk.data(), chunk.size())) return false;
                    since = rev;
                }
                return true;
            });
    });
}

HttpServer::~HttpServer() { stop(); }

bool HttpServer::start (int port)
{
    if (! server->bind_to_port ("127.0.0.1", port))
        return false;
    thread = std::thread ([this] { server->listen_after_bind(); });
    return true;
}

void HttpServer::stop()
{
    stopping = true;
    if (server) server->stop();
    if (thread.joinable()) thread.join();
}
