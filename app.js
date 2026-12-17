var createError = require('http-errors');
var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');

// session
const session = require("express-session");

// .env
require('dotenv').config()

const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret?.trim()) {
  throw new Error('SESSION_SECRET must be set before starting the server');
}

const { store: sessionStore } = require('./lib/session-store');

var taskRouter = require('./routes/task');
var userRouter = require('./routes/user');
var preferenceRouter = require('./routes/preference');
var courseRouter = require('./routes/course');
var importRouter = require('./routes/import');

var app = express();

if (process.env.NODE_ENV === 'production') {
  // Render terminates HTTPS and forwards HTTP; trust only the nearest proxy.
  app.set('trust proxy', 1);
}

// Documentation does not require a database session.
app.use('/docs', require('./docs'));


// session settings
app.use(session({
  name: "session",
  secret: sessionSecret, // 固定保存的隨機長字串
  resave: false,
  saveUninitialized: false,

  store: sessionStore,

  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 24, // 1 天
  },
}));

app.use(logger('dev'));
// Import owns its 256 KiB JSON parser and JSON parser-error responses.
app.use('/import', importRouter);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

app.get('/', (req, res, next) => {
  if (req.session?.isLogin !== true) {
    return res.redirect('/login.html');
  }

  next();
});

app.get('/login.html', (req, res, next) => {
  if (req.session?.isLogin === true) {
    return res.redirect('/');
  }

  next();
});

app.get('/index.html', (req, res) => {
  res.redirect('/');
});

app.use(express.static(path.join(__dirname, 'public')));

app.use('/task', taskRouter);
app.use('/', userRouter);
app.use('/prefer', preferenceRouter);
app.use('/course', courseRouter);

// catch 404 and forward to error handler
app.use((req, res, next) => {
  next(createError(404));
});

// error handler
app.use((err, req, res, next) => {
  var status = err.status || 500;
  if (status === 500) console.error(err);

  if (res.headersSent) return next(err);

  if (status === 500) {
    return res.status(500).json({ message: 'ServerError' });
  }

  res.status(status);
  res.sendFile(path.join(__dirname, 'views', status === 404 ? '404.html' : 'error.html'));
});

module.exports = app;
