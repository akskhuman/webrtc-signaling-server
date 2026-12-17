const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const http = require('http');
const url = require('url');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

// Serve static web viewer from 'public' folder at root URL '/'
app.use(express.static(path.join(__dirname, 'public')));

// Create HTTP server for Express and WebSocket integration
const server = http.createServer(app);

// Initialize WebSocket server
const wss = new WebSocketServer({ server });

// Status API endpoint
app.get('/status', (req, res) => {
  res.status(200).json({
    status: 'online',
    service: 'webrtc-signaling-server',
    activeConnections: wss.clients.size,
    activeRooms: rooms.size,
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// Room storage: Map<roomId, Set<WebSocket>>
const rooms = new Map();

wss.on('connection', (ws, req) => {
  // Extract room ID from query parameters (e.g., wss://your-server.onrender.com/?room=my_room)
  const parameters = url.parse(req.url, true).query;
  const roomId = parameters.room || 'default_room';

  console.log(`[Connect] Client joined room: ${roomId}`);

  if (!rooms.has(roomId)) {
    rooms.set(roomId, new Set());
  }
  const room = rooms.get(roomId);

  // Enforce 2 peers per room for 1-to-1 WebRTC calling
  if (room.size >= 2) {
    ws.send('STATE Impossible');
    ws.close(4001, 'Room is full');
    return;
  }

  room.add(ws);
  ws.roomId = roomId;

  // Broadcast updated room state
  updateRoomState(roomId);

  ws.on('message', (message) => {
    const messageStr = message.toString();
    console.log(`[Room: ${roomId}] Message received: ${messageStr.substring(0, 60)}...`);

    // Relay offer, answer, or ice messages to the other peer in the room
    for (const client of room) {
      if (client !== ws && client.readyState === WebSocket.OPEN) {
        client.send(messageStr);
      }
    }

    // Transition state to Active once offer/answer exchange begins
    if (messageStr.startsWith('OFFER') || messageStr.startsWith('ANSWER')) {
      for (const client of room) {
        if (client.readyState === WebSocket.OPEN) {
          client.send('STATE Active');
        }
      }
    }
  });

  ws.on('close', () => {
    console.log(`[Disconnect] Client left room: ${roomId}`);
    room.delete(ws);
    if (room.size === 0) {
      rooms.delete(roomId);
    } else {
      updateRoomState(roomId);
    }
  });

  ws.on('error', (error) => {
    console.error(`[Error] Room ${roomId}:`, error);
  });
});

function updateRoomState(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;

  // WebRTC session state matching your Android SignalingClient expectations
  const state = room.size === 2 ? 'STATE Ready' : 'STATE Impossible';
  console.log(`[Room: ${roomId}] State -> ${state} (Clients: ${room.size})`);

  for (const client of room) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(state);
    }
  }
}

server.listen(port, () => {
  console.log(`WebRTC Signaling Server listening on port ${port}`);
});
