# 🔊 Sinch Voice Calling Demo

A complete demo application for making PSTN (phone) calls from a web browser using the **Sinch In-App Calling SDK**.

## 📁 Project Structure

```
sinch_demo/
├── backend/                 # Node.js Express Backend
│   ├── src/
│   │   ├── index.js        # Express server entry point
│   │   ├── routes/
│   │   │   └── auth.js     # JWT token generation endpoint
│   │   └── utils/
│   │       └── jwt.js      # Sinch JWT generator utility
│   ├── .env                # Environment variables
│   └── package.json
│
└── frontend/               # React Vite Frontend
    ├── src/
    │   ├── components/
    │   │   └── PhoneDialer.jsx  # Main dialer component
    │   ├── services/
    │   │   ├── api.js          # Backend API calls
    │   │   └── sinch.js        # Sinch SDK wrapper
    │   ├── App.jsx
    │   ├── main.jsx
    │   └── index.css
    ├── index.html          # Includes Sinch SDK script
    ├── .env
    └── package.json
```

## 🔄 Flow Diagram

### Authentication Flow
```
┌─────────┐     ┌──────────┐     ┌─────────┐     ┌─────────────┐
│  User   │     │ Frontend │     │ Backend │     │ Sinch Cloud │
└────┬────┘     └────┬─────┘     └────┬────┘     └──────┬──────┘
     │               │                │                  │
     │ Open App      │                │                  │
     ├──────────────►│                │                  │
     │               │                │                  │
     │               │ Load Sinch SDK │                  │
     │               │◄───────────────┼──────────────────┤
     │               │                │                  │
     │ Enter User ID │                │                  │
     ├──────────────►│                │                  │
     │               │                │                  │
     │               │ Initialize Client (App Key)       │
     │               │───────────────────────────────────►
     │               │                │                  │
     │               │ onCredentialsRequired             │
     │               │◄───────────────────────────────────
     │               │                │                  │
     │               │ Request JWT    │                  │
     │               │───────────────►│                  │
     │               │                │                  │
     │               │   JWT Token    │                  │
     │               │◄───────────────┤                  │
     │               │                │                  │
     │               │ Register with JWT                 │
     │               │───────────────────────────────────►
     │               │                │                  │
     │               │ Client Started!│                  │
     │               │◄───────────────────────────────────
     │               │                │                  │
```

### Call Flow
```
┌─────────┐     ┌──────────┐     ┌─────────────┐     ┌─────────────┐
│  User   │     │ Frontend │     │ Sinch Cloud │     │ Phone (PSTN)│
└────┬────┘     └────┬─────┘     └──────┬──────┘     └──────┬──────┘
     │               │                  │                   │
     │ Enter Phone # │                  │                   │
     ├──────────────►│                  │                   │
     │               │                  │                   │
     │ Click "Call"  │                  │                   │
     ├──────────────►│                  │                   │
     │               │                  │                   │
     │               │ callPhoneNumber()│                   │
     │               │─────────────────►│                   │
     │               │                  │                   │
     │               │                  │ Connect to PSTN   │
     │               │                  │──────────────────►│
     │               │                  │                   │
     │               │ onCallProgressing│                   │
     │               │◄─────────────────┤                   │
     │               │                  │                   │
     │               │ onCallRinging    │    Ringing...     │
     │               │◄─────────────────┤                   │
     │               │                  │                   │
     │               │                  │    Answer         │
     │               │                  │◄──────────────────┤
     │               │                  │                   │
     │               │ onCallEstablished│                   │
     │               │◄─────────────────┤                   │
     │               │                  │                   │
     │ 🔊 Audio connected (WebRTC) ◄───►│◄─────────────────►│
     │               │                  │                   │
     │ Click "End"   │                  │                   │
     ├──────────────►│                  │                   │
     │               │                  │                   │
     │               │ hangup()         │                   │
     │               │─────────────────►│──────────────────►│
     │               │                  │                   │
     │               │ onCallEnded      │                   │
     │               │◄─────────────────┤                   │
     │               │                  │                   │
```

## 🚀 Getting Started

### Prerequisites

- Node.js 18+ 
- A [Sinch account](https://dashboard.sinch.com/signup)
- Sinch Application Key and Secret from [Dashboard](https://dashboard.sinch.com/voice/apps)

### 1. Configure Backend

```bash
cd backend

# Edit .env file with your Sinch credentials
# SINCH_APP_KEY=your_application_key
# SINCH_APP_SECRET=your_application_secret

# Install dependencies
npm install

# Start the server
npm run dev
```

### 2. Configure Frontend

```bash
cd frontend

# Edit .env if needed (optional)
# VITE_API_URL=http://localhost:3001
# VITE_SINCH_CALLER_ID=+1234567890

# Install dependencies
npm install

# Start the development server
npm run dev
```

### 3. Open in Browser

Navigate to `http://localhost:5173` and:

1. Enter a **User ID** (any unique identifier)
2. Enter your **Caller ID** (must be a verified number from Sinch dashboard)
3. Click **Initialize Sinch Client**
4. Enter a phone number in E.164 format (e.g., `+14155550101`)
5. Click **Call** to make a PSTN call!

## ⚠️ Important Notes

### Trial Account Limitations

- **Verified Numbers Only**: With a trial account, you can only call [verified numbers](https://dashboard.sinch.com/numbers/verified-numbers)
- **Test Number**: You get a free test number for 14 days
- **Credits**: PSTN calls require credits. Add credits on your [Account page](https://dashboard.sinch.com/account)

### Phone Number Format

Always use **E.164 format** for phone numbers:
- US: `+14155550101`
- UK: `+442071234567`
- VN: `+84901234567`

### Security

- **Never expose** your Application Secret in the frontend
- The backend generates JWT tokens securely
- Tokens expire after 10 minutes by default

## 📚 API Endpoints

### Backend API

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health check |
| GET | `/api/auth/config` | Get Sinch App Key (public) |
| POST | `/api/auth/token` | Generate JWT token |

### Token Request Body

```json
{
  "userId": "unique_user_id"
}
```

### Token Response

```json
{
  "success": true,
  "token": "eyJhbGciOiJI...",
  "userId": "unique_user_id",
  "expiresIn": 600
}
```

## 🔗 Resources

- [Sinch In-App Calling Documentation](https://developers.sinch.com/docs/in-app-calling)
- [JavaScript SDK Reference](https://download.sinch.com/js/latest/reference/index.html)
- [Sinch Dashboard](https://dashboard.sinch.com)
- [GitHub Reference App](https://github.com/sinch/rtc-reference-applications/tree/master/javascript)

## 📄 License

MIT License
# sink_demo
