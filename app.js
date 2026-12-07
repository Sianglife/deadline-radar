var createError = require('http-errors');
var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');

// session
const session = require("express-session");
const MongoStore = require("connect-mongodb-session")(session);

// .env
require('dotenv').config()

var tasksRouter = require('./routes/tasks');
var accountsRouter = require('./routes/accounts');
var preferenceRouter = require('./routes/preference');
var subjectsRouter = require('./routes/subjects');

var app = express();


// session settings
app.use(session({
  name: "session",
  secret: process.env.SESSION_SECRET, // 固定保存的隨機長字串
  resave: false,
  saveUninitialized: false,

  store: new MongoStore({
    uri: process.env.MONGO_URI,
    databaseName: 'session'
  }),

  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 24, // 1 天
  },
}));

app.use(logger('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.use('/tasks', tasksRouter);
app.use('/', accountsRouter);
app.use('/perfer', preferenceRouter);
app.use('/subject', subjectsRouter);

// catch 404 and forward to error handler
app.use(() => {
  next(createError(404));
});

// error handler
app.use(() => {
  if (res.headersSent) return next(err);

  var status = err.status || 500;
  res.status(status);
  res.sendFile(path.join(__dirname, 'views', status === 404 ? '404.html' : 'error.html'));
});

module.exports = app;
