// Local HTTP server for the brain (prototype transport; gRPC later with the same shapes).
//   GET  /health                  -> { ok, rev }
//   POST /command                 body { id, name, params, undoGroup } -> { id, ok, result | error }
//   GET  /events?since=<rev>      Server-Sent Events, one EngineEvent JSON per "data:" line
// Every request needs "Authorization: Bearer <token>". Binds to 127.0.0.1 only.

#pragma once

#include "Session.h"
#include <thread>
#include <atomic>
#include <memory>

namespace httplib { class Server; }

class HttpServer
{
public:
    HttpServer (Session&, EventLog&, juce::String token);
    ~HttpServer();

    /** Starts listening on a background thread. Returns false if the port is taken. */
    bool start (int port);
    void stop();

private:
    Session& session;
    EventLog& events;
    std::string token;
    std::unique_ptr<httplib::Server> server;
    std::thread thread;
    std::atomic<bool> stopping { false };
};
