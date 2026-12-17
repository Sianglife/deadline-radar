var createError = require('http-errors');
var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');

// Load environment before selecting the startup mode.
require('dotenv').config();
const frontendOnly = process.env.FRONTEND_ONLY === 'true' ||
  !process.env.MONGO_URI?.trim();

var app = express();
app.set('frontendOnly', frontendOnly);

if (process.env.NODE_ENV === 'production') {
  // Render terminates HTTPS and forwards HTTP; trust only the nearest proxy.
  app.set('trust proxy', 1);
}

if (!frontendOnly) {
  const session = require('express-session');
  const { store: sessionStore } = require('./lib/session-store');
  const taskRouter = require('./routes/task');
  const userRouter = require('./routes/user');
  const preferenceRouter = require('./routes/preference');
  const courseRouter = require('./routes/course');
  const importRouter = require('./routes/import');

  // Documentation does not require a database session.
  app.use('/docs', require('./docs'));


  // session settings
  app.use(session({
    name: "session",
    secret: process.env.SESSION_SECRET, // 固定保存的隨機長字串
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

  app.use('/task', taskRouter);
  app.use('/', userRouter);
  app.use('/prefer', preferenceRouter);
  app.use('/course', courseRouter);

}

if (!frontendOnly) {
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
}

app.get('/index.html', (req, res) => {
  res.redirect('/');
});

app.use(express.static(path.join(__dirname, 'public')));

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
