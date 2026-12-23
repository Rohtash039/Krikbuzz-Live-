// Fictional teams and players. Each list is in batting order; the last five bowl.
export const TEAMS = {
  'Mumbai Monsoon': ['Aarav Mehta', 'Kabir Rane', 'Dev Kulkarni', 'Ishaan Pawar', 'Rohan Shetty', 'Neel Desai', 'Yash Thakur', 'Farhan Qazi', 'Vivaan Sawant', 'Arjun Bhosale', 'Sameer Naik'],
  'Chennai Cyclones': ['Karthik Iyer', 'Pranav Raman', 'Surya Menon', 'Adithya Nair', 'Vignesh Kumar', 'Harish Pillai', 'Sanjay Varma', 'Mithun Raj', 'Ashwin Selvam', 'Tarun Bhaskar', 'Nikhil Murugan'],
  'Delhi Falcons': ['Rudra Malhotra', 'Manav Sethi', 'Aditya Chauhan', 'Parth Bansal', 'Gaurav Tyagi', 'Himanshu Rawat', 'Lakshay Dahiya', 'Ritik Saini', 'Uday Khanna', 'Zaid Mirza', 'Ojas Grover'],
  'Kolkata Comets': ['Ritwik Sen', 'Anik Bose', 'Soham Dutta', 'Debu Ghosh', 'Arnab Roy', 'Ishan Mitra', 'Pritam Das', 'Sayan Pal', 'Tanmoy Saha', 'Rishav Guha', 'Kunal Nandi'],
  'Bengaluru Blazers': ['Chirag Gowda', 'Tejas Hegde', 'Mohan Shenoy', 'Akash Reddy', 'Varun Bhat', 'Rakesh Prasad', 'Sujay Kamath', 'Naveen Acharya', 'Darshan Urs', 'Kiran Poojary', 'Faisal Baig'],
  'Punjab Panthers': ['Harjot Gill', 'Simran Sandhu', 'Gurnoor Brar', 'Jaskaran Mann', 'Amrit Dhillon', 'Navdeep Cheema', 'Prabhjot Sidhu', 'Karan Bajwa', 'Ekam Virk', 'Manjot Randhawa', 'Ranveer Sohi'],
};

// The demo league: a full round robin, one round per line, played over and over. Each team
// meets the other five once a season.
export const FIXTURES = [
  ['Mumbai Monsoon', 'Chennai Cyclones'], ['Delhi Falcons', 'Kolkata Comets'], ['Bengaluru Blazers', 'Punjab Panthers'],
  ['Mumbai Monsoon', 'Delhi Falcons'], ['Chennai Cyclones', 'Bengaluru Blazers'], ['Kolkata Comets', 'Punjab Panthers'],
  ['Mumbai Monsoon', 'Kolkata Comets'], ['Chennai Cyclones', 'Punjab Panthers'], ['Delhi Falcons', 'Bengaluru Blazers'],
  ['Bengaluru Blazers', 'Mumbai Monsoon'], ['Chennai Cyclones', 'Kolkata Comets'], ['Punjab Panthers', 'Delhi Falcons'],
  ['Punjab Panthers', 'Mumbai Monsoon'], ['Delhi Falcons', 'Chennai Cyclones'], ['Kolkata Comets', 'Bengaluru Blazers'],
];

export const ALL_PLAYERS = Object.values(TEAMS).flat();
export const fixtureFor = (run) => FIXTURES[(run - 1) % FIXTURES.length];
