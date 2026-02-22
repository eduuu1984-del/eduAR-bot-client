const { initializeApp } = require('firebase/app');
const { getFirestore } = require('firebase/firestore');

// Reemplaza estos valores con los de tu consola de Firebase (Project Settings > General > Your apps)
const firebaseConfig = {
  apiKey: "AIzaSyCAC7MNDgezPD--UQF7_7X65OK-9BFLjB4",
  authDomain: "botpresupuestos.firebaseapp.com",
  projectId: "botpresupuestos",
  storageBucket: "botpresupuestos.firebasestorage.app",
  messagingSenderId: "1064021533438",
  appId: "1:1064021533438:web:3ea7121ab14843bc22bbaf",
  measurementId: "G-NWFXXV6G67"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

module.exports = { db };