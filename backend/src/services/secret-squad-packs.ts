/**
 * Secret Squad word bank and office plans (docs/secret-squad.md). Plain data:
 * the rules that use it are in secret-squad-engine.ts.
 *
 * Bank: one category per squad. A squad of n takes the category's FIRST n
 * words, in the order listed, so small squads always get one easy word and
 * the traps (words that look like they belong to another category played in
 * the same round). A word is used once per round: every word in the bank is
 * different (checked by src/scripts/secret-squad-packs-check.ts).
 *
 * Plans: which categories each office's rounds use, with that office's squad
 * size, hunt length and break. A family of categories plays in the same
 * round so its traps trick each other. `secret-squad.ts schedule` copies a
 * plan into a session (by office name, or `--plan <name>`); nothing here is
 * read while a game runs except through the session's own round settings.
 *
 * Source: the "Secret Squad — Developer Handoff" word packs, 16 Oct 2026.
 */

export interface SquadCategory {
  category: string;
  /** In dealing order: member 1 gets words[0], member 2 words[1], … */
  words: string[];
  /** The words meant to pull toward another category (for people, not the server). */
  traps: string[];
}

export interface SquadPlanRound {
  squadSize: number;
  huntMs: number;
  /** The break after it; ignored after the last round. */
  breakMs: number;
  /** Categories for this round's squads, taken in this order. */
  categories: string[];
}

export interface SquadPlan {
  /** The office name it is for (compared without case or surrounding space). */
  name: string;
  /** How many people the plan was written for. */
  people: number;
  rounds: SquadPlanRound[];
}

export const SQUAD_BANK: SquadCategory[] = [
  {
    category: 'Pets',
    words: ['Dog', 'Parrot', 'Cat', 'Goldfish', 'Rabbit', 'Tortoise', 'Puppy', 'Kitten', 'Labrador', 'Pomeranian'],
    traps: ['Parrot', 'Goldfish', 'Rabbit'],
  },
  {
    category: 'Predators',
    words: ['Lion', 'Jaguar', 'Shark', 'Leopard', 'Cheetah', 'Wolf', 'Fox', 'Crocodile', 'Cobra', 'Panther'],
    traps: ['Jaguar', 'Shark'],
  },
  {
    category: 'Herbivores',
    words: ['Elephant', 'Camel', 'Zebra', 'Giraffe', 'Deer', 'Rhino', 'Hippo', 'Kangaroo', 'Panda', 'Gorilla'],
    traps: ['Camel'],
  },
  {
    category: 'Aquatic animals',
    words: ['Dolphin', 'Starfish', 'Octopus', 'Jellyfish', 'Seahorse', 'Whale', 'Crab', 'Turtle', 'Prawn', 'Seal'],
    traps: ['Starfish', 'Jellyfish', 'Seahorse'],
  },
  {
    category: 'Planets',
    words: ['Saturn', 'Mercury', 'Venus', 'Earth', 'Jupiter', 'Uranus', 'Neptune', 'Pluto'],
    traps: ['Mercury'],
  },
  {
    category: 'Fruits',
    words: ['Mango', 'Orange', 'Kiwi', 'Banana', 'Grapes', 'Papaya', 'Guava', 'Watermelon', 'Pineapple', 'Apple'],
    traps: ['Orange', 'Kiwi'],
  },
  {
    category: 'Veggies',
    words: ['Potato', 'Tomato', 'Ladyfinger', 'Drumstick', 'Onion', 'Brinjal', 'Cabbage', 'Palak', 'Gobhi', 'Carrot'],
    traps: ['Tomato', 'Ladyfinger', 'Drumstick'],
  },
  {
    category: 'North Indian food',
    words: ['Chole Bhature', 'Rajma Chawal', 'Paratha', 'Butter Chicken', 'Dal Makhani', 'Paneer Tikka', 'Naan', 'Kachori', 'Lassi', 'Makki di Roti'],
    traps: [],
  },
  {
    category: 'South Indian food',
    words: ['Idli', 'Pongal', 'Dosa', 'Vada', 'Sambar', 'Upma', 'Uttapam', 'Appam', 'Rasam', 'Payasam'],
    traps: ['Pongal'],
  },
  {
    category: 'Ice cream flavours',
    words: ['Vanilla', 'Strawberry', 'Kulfi', 'Belgian Chocolate', 'Tender Coconut', 'Butterscotch', 'Kesar Pista', 'Tutti Frutti', 'Black Currant', 'Choco Chip'],
    traps: ['Strawberry', 'Kulfi', 'Belgian Chocolate', 'Tender Coconut'],
  },
  {
    category: 'Body parts',
    words: ['Elbow', 'Palm', 'Knee', 'Nail', 'Thumb', 'Ankle', 'Chin', 'Ear', 'Nose', 'Lip'],
    traps: ['Palm'],
  },
  {
    category: 'Internal organs',
    words: ['Brain', 'Kidney', 'Stomach', 'Lungs', 'Liver', 'Intestine', 'Appendix', 'Bladder', 'Food Pipe', 'Windpipe'],
    traps: ['Kidney', 'Stomach', 'Appendix'],
  },
  {
    category: 'Shapes',
    words: ['Circle', 'Heart', 'Cone', 'Diamond', 'Square', 'Triangle', 'Star', 'Oval', 'Cube', 'Arrow'],
    traps: ['Heart', 'Cone', 'Diamond'],
  },
  {
    category: 'Sports',
    words: ['Hockey', 'Chess', 'Cricket', 'Football', 'Kabaddi', 'Kho-Kho', 'Badminton', 'Tennis', 'Wrestling', 'Volleyball'],
    traps: ['Chess', 'Cricket'],
  },
  {
    category: 'Board games',
    words: ['Ludo', 'Carrom', 'Snakes & Ladders', 'Business', 'Scrabble', 'Chinese Checkers', 'Pictionary'],
    traps: ['Carrom'],
  },
  {
    category: 'Dances',
    words: ['Bhangra', 'Garba', 'Dandiya', 'Kathak', 'Bharatanatyam', 'Ghoomar', 'Lavani', 'Kuchipudi', 'Odissi', 'Kathakali'],
    traps: ['Garba', 'Dandiya'],
  },
  {
    category: 'Festivals',
    words: ['Diwali', 'Bihu', 'Onam', 'Holi', 'Eid', 'Christmas', 'Navratri', 'Lohri', 'Durga Puja', 'Raksha Bandhan'],
    traps: ['Bihu'],
  },
  {
    category: 'Cars',
    words: ['Creta', 'Safari', 'Scorpio', 'Swift', 'Thar', 'Nano', 'Alto', 'Innova', 'Fortuner', 'Wagon R'],
    traps: ['Safari', 'Scorpio'],
  },
  {
    category: 'Phone brands',
    words: ['Samsung', 'BlackBerry', 'Redmi', 'Vivo', 'Oppo', 'Realme', 'OnePlus', 'Nokia', 'Motorola', 'Lava'],
    traps: ['BlackBerry'],
  },
  {
    category: 'Watch brands',
    words: ['Titan', 'Noise', 'boAt', 'Fastrack', 'Casio', 'Sonata', 'Timex', 'Fossil', 'Rolex', 'HMT'],
    traps: ['Noise', 'boAt'],
  },
  {
    category: 'Airlines',
    words: ['Air India', 'IndiGo', 'SpiceJet', 'Emirates', 'Vistara', 'Akasa', 'Qatar Airways', 'Etihad', 'Lufthansa', 'British Airways'],
    traps: ['IndiGo', 'SpiceJet'],
  },
  {
    category: 'Office items',
    words: ['Stapler', 'Mouse', 'Keyboard', 'Monitor', 'Laptop', 'Printer', 'Pen', 'Notebook', 'Calendar', 'Whiteboard'],
    traps: ['Mouse', 'Keyboard'],
  },
  {
    category: 'Colours',
    words: ['Red', 'Peach', 'Lime', 'Blue', 'Green', 'Yellow', 'Pink', 'Purple', 'Maroon', 'Brown'],
    traps: ['Peach', 'Lime'],
  },
  {
    category: 'Rivers',
    words: ['Ganga', 'Yamuna', 'Kaveri', 'Narmada', 'Godavari', 'Brahmaputra', 'Sutlej', 'Hooghly', 'Ravi', 'Nile'],
    traps: [],
  },
  {
    category: 'Europe',
    words: ['France', 'Russia', 'Germany', 'Italy', 'Spain', 'England', 'Switzerland', 'Greece', 'Netherlands', 'Portugal'],
    traps: ['Russia'],
  },
  {
    category: 'Asia',
    words: ['Japan', 'China', 'Nepal', 'Bhutan', 'Sri Lanka', 'Thailand', 'Singapore', 'Malaysia', 'Bangladesh', 'Indonesia'],
    traps: [],
  },
  {
    category: 'Chocolates',
    words: ['Dairy Milk', 'Mars', 'Five Star', 'Gems', 'Galaxy', 'Munch', 'Perk', 'KitKat', 'Milky Bar', 'Eclairs'],
    traps: ['Mars', 'Five Star', 'Gems', 'Galaxy'],
  },
  {
    category: 'Mithai',
    words: ['Laddoo', 'Jalebi', 'Barfi', 'Rasgulla', 'Gulab Jamun', 'Peda', 'Kaju Katli', 'Rasmalai', 'Halwa', 'Sandesh'],
    traps: [],
  },
  {
    category: 'Biscuits',
    words: ['Parle-G', 'Tiger', 'Hide & Seek', 'Monaco', 'Good Day', 'Marie', 'Bourbon', 'Oreo', 'Krackjack', '50-50'],
    traps: ['Tiger', 'Hide & Seek'],
  },
  {
    category: 'Birds',
    words: ['Peacock', 'Kingfisher', 'Sparrow', 'Crow', 'Eagle', 'Owl', 'Pigeon', 'Myna', 'Koel', 'Swan'],
    traps: ['Kingfisher'],
  },
  {
    category: 'Insects',
    words: ['Ant', 'Butterfly', 'Mosquito', 'Bee', 'Housefly', 'Cockroach', 'Grasshopper', 'Dragonfly', 'Firefly', 'Termite'],
    traps: [],
  },
  {
    category: 'Cricket words',
    words: ['Wicket', 'Duck', 'Bat', 'Six', 'Four', 'Over', 'Boundary', 'Catch', 'Run', 'Pitch'],
    traps: ['Duck', 'Bat'],
  },
  {
    category: 'Jewellery',
    words: ['Bangle', 'Ring', 'Chain', 'Necklace', 'Earrings', 'Payal', 'Nath', 'Bracelet', 'Kada', 'Locket'],
    traps: ['Ring', 'Chain'],
  },
  {
    category: 'Clothes',
    words: ['Saree', 'Tie', 'Kurta', 'Jeans', 'Shirt', 'Dupatta', 'Jacket', 'Sweater', 'Socks', 'Lehenga'],
    traps: ['Tie'],
  },
  {
    category: 'Instruments',
    words: ['Sitar', 'Drum', 'Flute', 'Tabla', 'Guitar', 'Harmonium', 'Dholak', 'Piano', 'Violin', 'Shehnai'],
    traps: [],
  },
  {
    category: 'Flowers',
    words: ['Rose', 'Sunflower', 'Lotus', 'Jasmine', 'Marigold', 'Hibiscus', 'Tulip', 'Lily', 'Champa', 'Raat Ki Rani'],
    traps: ['Sunflower'],
  },
  {
    category: 'Cities',
    words: ['Delhi', 'Mumbai', 'Kolkata', 'Chennai', 'Jaipur', 'Pune', 'Agra', 'Lucknow', 'Indore', 'Bhopal'],
    traps: [],
  },
  {
    category: 'Spices',
    words: ['Haldi', 'Mustard', 'Jeera', 'Elaichi', 'Laung', 'Dalchini', 'Kali Mirch', 'Ajwain', 'Hing', 'Saunf'],
    traps: ['Mustard'],
  },
  {
    category: 'Breakfast',
    words: ['Poha', 'Cornflakes', 'Bread Butter', 'Toast', 'Omelette', 'Boiled Eggs', 'Oats', 'Sandwich', 'Chilla', 'Muesli'],
    traps: ['Cornflakes'],
  },
  {
    category: 'Weather',
    words: ['Rain', 'Cloud', 'Storm', 'Thunder', 'Fog', 'Monsoon', 'Snow', 'Breeze', 'Rainbow', 'Lightning'],
    traps: ['Cloud'],
  },
  {
    category: 'Hot drinks',
    words: ['Chai', 'Hot Chocolate', 'Coffee', 'Green Tea', 'Kadha', 'Haldi Doodh', 'Lemon Tea', 'Badam Milk', 'Filter Coffee', 'Bournvita'],
    traps: ['Hot Chocolate'],
  },
  {
    category: 'Cold drinks',
    words: ['Thums Up', 'Red Bull', 'Mountain Dew', 'Sprite', 'Limca', 'Maaza', 'Frooti', 'Pepsi', 'Coke', 'Rooh Afza'],
    traps: ['Red Bull', 'Mountain Dew'],
  },
  // ---- December 2026: new categories, so Convrse HQ (which played all of the above on 19 Oct) sees none twice.
  {
    category: 'Christmas time',
    words: ['Santa', 'Reindeer', 'Mistletoe', 'Sleigh', 'Snowman', 'Stocking', 'Candy Cane'],
    traps: [],
  },
  {
    category: 'Winter wear',
    words: ['Muffler', 'Gloves', 'Beanie', 'Shawl', 'Thermals', 'Hoodie', 'Overcoat'],
    traps: [],
  },
  {
    category: 'Bollywood films',
    words: ['Sholay', 'Lagaan', 'Dangal', 'DDLJ', '3 Idiots', 'Pathaan', 'Jawan'],
    traps: [],
  },
  {
    category: 'Bollywood stars',
    words: ['Shah Rukh', 'Salman', 'Aamir', 'Deepika', 'Alia', 'Ranbir', 'Katrina'],
    traps: [],
  },
  {
    category: 'Film villains',
    words: ['Gabbar', 'Mogambo', 'Shakaal', 'Kancha Cheena', 'Crime Master Gogo', 'Dr. Dang', 'Lotiya Pathan'],
    traps: [],
  },
  {
    category: 'Cricketers',
    words: ['Virat', 'Dhoni', 'Sachin', 'Rohit', 'Bumrah', 'Jadeja', 'Hardik'],
    traps: [],
  },
  {
    category: 'IPL teams',
    words: ['Mumbai Indians', 'Chennai Super Kings', 'RCB', 'KKR', 'Sunrisers', 'Rajasthan Royals', 'Delhi Capitals'],
    traps: [],
  },
  {
    category: 'Indian sports stars',
    words: ['Neeraj Chopra', 'PV Sindhu', 'Mary Kom', 'Saina Nehwal', 'Milkha Singh', 'Abhinav Bindra', 'Sania Mirza'],
    traps: [],
  },
  {
    category: 'Footballers',
    words: ['Messi', 'Ronaldo', 'Neymar', 'Mbappe', 'Beckham', 'Pele', 'Sunil Chhetri'],
    traps: [],
  },
  {
    category: 'Olympic events',
    words: ['Archery', 'Boxing', 'Swimming', 'Shooting', 'Javelin', 'Weightlifting', 'Fencing'],
    traps: [],
  },
  {
    category: 'Gym',
    words: ['Treadmill', 'Dumbbell', 'Push-up', 'Squat', 'Plank', 'Barbell', 'Skipping Rope'],
    traps: [],
  },
  {
    category: 'Yoga',
    words: ['Surya Namaskar', 'Tadasana', 'Shavasana', 'Bhujangasana', 'Vrikshasana', 'Padmasana', 'Pranayama'],
    traps: [],
  },
  {
    category: 'Superheroes',
    words: ['Spider-Man', 'Batman', 'Superman', 'Iron Man', 'Thor', 'Hulk', 'Shaktimaan'],
    traps: [],
  },
  {
    category: 'Cartoons',
    words: ['Tom & Jerry', 'Doraemon', 'Chhota Bheem', 'Shin-chan', 'Mickey Mouse', 'Pikachu', 'Scooby-Doo'],
    traps: [],
  },
  {
    category: 'Fairy tales',
    words: ['Cinderella', 'Snow White', 'Rapunzel', 'Aladdin', 'Pinocchio', 'Peter Pan', 'Shrek'],
    traps: [],
  },
  {
    category: 'Harry Potter',
    words: ['Hogwarts', 'Dumbledore', 'Hermione', 'Voldemort', 'Quidditch', 'Hagrid', 'Snape'],
    traps: [],
  },
  {
    category: 'TV shows',
    words: ['KBC', 'Bigg Boss', 'Shark Tank', 'Indian Idol', 'MasterChef', 'Taarak Mehta', 'CID'],
    traps: [],
  },
  {
    category: 'Web series',
    words: ['Sacred Games', 'Mirzapur', 'Panchayat', 'The Family Man', 'Kota Factory', 'Scam 1992', 'Money Heist'],
    traps: [],
  },
  {
    category: 'Hollywood films',
    words: ['Titanic', 'Avatar', 'Inception', 'Jurassic Park', 'Frozen', 'Joker', 'Interstellar'],
    traps: [],
  },
  {
    category: 'Singers',
    words: ['Arijit Singh', 'Lata Mangeshkar', 'Kishore Kumar', 'Shreya Ghoshal', 'Sonu Nigam', 'Badshah', 'Diljit'],
    traps: [],
  },
  {
    category: 'Music styles',
    words: ['Rock', 'Jazz', 'Pop', 'Hip Hop', 'Classical', 'Sufi', 'Ghazal'],
    traps: [],
  },
  {
    category: 'Card games',
    words: ['Poker', 'Rummy', 'Uno', 'Monopoly', 'Teen Patti', 'Bridge', 'Solitaire'],
    traps: [],
  },
  {
    category: 'Video games',
    words: ['Minecraft', 'PUBG', 'GTA', 'Fortnite', 'FIFA', 'Candy Crush', 'Subway Surfers'],
    traps: [],
  },
  {
    category: 'Childhood games',
    words: ['Gilli Danda', 'Pithu', 'Lattu', 'Kanche', 'Hopscotch', 'Antakshari', 'Pakdam Pakdai'],
    traps: [],
  },
  {
    category: 'Social apps',
    words: ['Instagram', 'WhatsApp', 'Facebook', 'Snapchat', 'LinkedIn', 'YouTube', 'Telegram'],
    traps: [],
  },
  {
    category: 'Shopping apps',
    words: ['Zomato', 'Swiggy', 'Blinkit', 'Zepto', 'Amazon', 'Flipkart', 'Myntra'],
    traps: [],
  },
  {
    category: 'Payments',
    words: ['Paytm', 'PhonePe', 'Google Pay', 'UPI', 'BHIM', 'Razorpay', 'CRED'],
    traps: [],
  },
  {
    category: 'Work apps',
    words: ['Slack', 'Zoom', 'Teams', 'Gmail', 'Excel', 'PowerPoint', 'Notion'],
    traps: [],
  },
  {
    category: '3D words',
    words: ['Render', 'Mesh', 'Texture', 'Polygon', 'Vertex', 'Shader', 'Rig'],
    traps: [],
  },
  {
    category: 'Design software',
    words: ['Blender', 'Maya', 'Photoshop', 'Figma', 'Unity', 'Unreal', 'ZBrush'],
    traps: [],
  },
  {
    category: 'Code languages',
    words: ['Python', 'Java', 'JavaScript', 'C++', 'Kotlin', 'Rust', 'PHP'],
    traps: [],
  },
  {
    category: 'Computer parts',
    words: ['CPU', 'RAM', 'Hard Disk', 'Motherboard', 'Pen Drive', 'Webcam', 'Router'],
    traps: [],
  },
  {
    category: 'Office life',
    words: ['Meeting', 'Deadline', 'Appraisal', 'Payday', 'Standup', 'Lunch Break', 'Overtime'],
    traps: [],
  },
  {
    category: 'Car makers',
    words: ['Maruti', 'Hyundai', 'Tata', 'Mahindra', 'Toyota', 'Honda', 'Kia'],
    traps: [],
  },
  {
    category: 'Bikes',
    words: ['Royal Enfield', 'Hero', 'Bajaj', 'TVS', 'Yamaha', 'KTM', 'Harley-Davidson'],
    traps: [],
  },
  {
    category: 'Getting around',
    words: ['Auto', 'Rickshaw', 'Bus', 'Metro', 'Scooter', 'Truck', 'Tractor'],
    traps: [],
  },
  {
    category: 'Metro lines',
    words: ['Yellow Line', 'Blue Line', 'Magenta Line', 'Violet Line', 'Pink Line', 'Airport Express', 'Rapid Metro'],
    traps: [],
  },
  {
    category: 'Gurgaon spots',
    words: ['Cyber Hub', 'Ambience Mall', 'Sector 29', 'Golf Course Road', 'MG Road', 'Huda City Centre', 'Sohna Road'],
    traps: [],
  },
  {
    category: 'Monuments',
    words: ['Taj Mahal', 'Qutub Minar', 'India Gate', 'Red Fort', 'Charminar', 'Gateway of India', 'Hawa Mahal'],
    traps: [],
  },
  {
    category: 'World landmarks',
    words: ['Eiffel Tower', 'Statue of Liberty', 'Great Wall', 'Colosseum', 'Pyramids', 'Big Ben', 'Burj Khalifa'],
    traps: [],
  },
  {
    category: 'Hill stations',
    words: ['Shimla', 'Manali', 'Ooty', 'Darjeeling', 'Mussoorie', 'Munnar', 'Nainital'],
    traps: [],
  },
  {
    category: 'Islands',
    words: ['Maldives', 'Bali', 'Andaman', 'Lakshadweep', 'Phuket', 'Hawaii', 'Mauritius'],
    traps: [],
  },
  {
    category: 'Indian states',
    words: ['Punjab', 'Kerala', 'Goa', 'Rajasthan', 'Gujarat', 'Assam', 'Bihar'],
    traps: [],
  },
  {
    category: 'Capitals',
    words: ['London', 'Paris', 'Tokyo', 'Moscow', 'Canberra', 'Ottawa', 'Cairo'],
    traps: [],
  },
  {
    category: 'Far countries',
    words: ['Brazil', 'Argentina', 'Mexico', 'Canada', 'Kenya', 'South Africa', 'Peru'],
    traps: [],
  },
  {
    category: 'Languages',
    words: ['Hindi', 'Tamil', 'Bengali', 'Marathi', 'Telugu', 'Punjabi', 'Kannada'],
    traps: [],
  },
  {
    category: 'Currencies',
    words: ['Rupee', 'Dollar', 'Euro', 'Pound', 'Yen', 'Dirham', 'Taka'],
    traps: [],
  },
  {
    category: 'Kitchen',
    words: ['Tawa', 'Kadai', 'Pressure Cooker', 'Belan', 'Chimta', 'Mixer', 'Spatula'],
    traps: [],
  },
  {
    category: 'Furniture',
    words: ['Sofa', 'Almirah', 'Bed', 'Dining Table', 'Stool', 'Bookshelf', 'Recliner'],
    traps: [],
  },
  {
    category: 'Bathroom',
    words: ['Bucket', 'Mug', 'Towel', 'Soap', 'Shampoo', 'Toothbrush', 'Geyser'],
    traps: [],
  },
  {
    category: 'Rooms',
    words: ['Kitchen Room', 'Bedroom', 'Balcony', 'Terrace', 'Garage', 'Washroom', 'Living Room'],
    traps: [],
  },
  {
    category: 'Stationery',
    words: ['Eraser', 'Sharpener', 'Ruler', 'Compass', 'Crayons', 'Glue Stick', 'Highlighter'],
    traps: [],
  },
  {
    category: 'Tools',
    words: ['Hammer', 'Screwdriver', 'Wrench', 'Pliers', 'Drill', 'Saw', 'Chisel'],
    traps: [],
  },
  {
    category: 'Containers',
    words: ['Bottle', 'Jar', 'Box', 'Basket', 'Bag', 'Tiffin', 'Thermos'],
    traps: [],
  },
  {
    category: 'Jobs',
    words: ['Doctor', 'Teacher', 'Pilot', 'Chef', 'Lawyer', 'Engineer', 'Farmer'],
    traps: [],
  },
  {
    category: 'Hospital',
    words: ['Stethoscope', 'Syringe', 'Bandage', 'Stretcher', 'Thermometer', 'Ambulance', 'X-Ray'],
    traps: [],
  },
  {
    category: 'Fast food',
    words: ['Pizza', 'Burger', 'Momos', 'Fries', 'Hot Dog', 'Taco', 'Pasta'],
    traps: [],
  },
  {
    category: 'Street food',
    words: ['Pani Puri', 'Bhel Puri', 'Vada Pav', 'Aloo Tikki', 'Pav Bhaji', 'Dabeli', 'Chaat'],
    traps: [],
  },
  {
    category: 'Desserts',
    words: ['Brownie', 'Cheesecake', 'Pastry', 'Pudding', 'Tiramisu', 'Cupcake', 'Donut'],
    traps: [],
  },
  {
    category: 'Dry fruits',
    words: ['Almond', 'Cashew', 'Walnut', 'Raisin', 'Pistachio', 'Dates', 'Fig'],
    traps: [],
  },
  {
    category: 'Dals',
    words: ['Moong', 'Masoor', 'Chana', 'Urad', 'Toor', 'Lobia', 'Kulthi'],
    traps: [],
  },
  {
    category: 'Breads',
    words: ['Roti', 'Kulcha', 'Bhatura', 'Puri', 'Thepla', 'Bagel', 'Croissant'],
    traps: [],
  },
  {
    category: 'Rice dishes',
    words: ['Biryani', 'Pulao', 'Khichdi', 'Fried Rice', 'Curd Rice', 'Jeera Rice', 'Lemon Rice'],
    traps: [],
  },
  {
    category: 'Namkeen',
    words: ['Samosa', 'Pakora', 'Dhokla', 'Khandvi', 'Mathri', 'Bhujia', 'Chakli'],
    traps: [],
  },
  {
    category: 'Packet snacks',
    words: ['Lays', 'Kurkure', 'Bingo', 'Pringles', 'Uncle Chips', 'Haldiram', 'Too Yumm'],
    traps: [],
  },
  {
    category: 'On the table',
    words: ['Ketchup', 'Mayonnaise', 'Chutney', 'Achaar', 'Honey', 'Jam', 'Vinegar'],
    traps: [],
  },
  {
    category: 'Dairy',
    words: ['Milk', 'Curd', 'Paneer', 'Ghee', 'Cheese', 'Butter', 'Cream'],
    traps: [],
  },
  {
    category: 'Grains',
    words: ['Wheat', 'Rice', 'Bajra', 'Jowar', 'Ragi', 'Maize', 'Barley'],
    traps: [],
  },
  {
    category: 'More fruits',
    words: ['Lychee', 'Pomegranate', 'Chikoo', 'Apricot', 'Sitaphal', 'Plum', 'Cherry'],
    traps: [],
  },
  {
    category: 'More veggies',
    words: ['Capsicum', 'Broccoli', 'Beetroot', 'Radish', 'Peas', 'Lauki', 'Karela'],
    traps: [],
  },
  {
    category: 'Cooking',
    words: ['Fry', 'Boil', 'Bake', 'Grill', 'Roast', 'Steam', 'Saute'],
    traps: [],
  },
  {
    category: 'Farm animals',
    words: ['Cow', 'Buffalo', 'Goat', 'Sheep', 'Horse', 'Donkey', 'Hen'],
    traps: [],
  },
  {
    category: 'Small animals',
    words: ['Squirrel', 'Monkey', 'Lizard', 'Frog', 'Snail', 'Hedgehog', 'Mongoose'],
    traps: [],
  },
  {
    category: 'Prehistoric',
    words: ['T-Rex', 'Mammoth', 'Velociraptor', 'Stegosaurus', 'Triceratops', 'Pterodactyl', 'Dodo'],
    traps: [],
  },
  {
    category: 'Animal sounds',
    words: ['Bark', 'Meow', 'Moo', 'Roar', 'Hiss', 'Quack', 'Chirp'],
    traps: [],
  },
  {
    category: 'Space',
    words: ['Moon', 'Sun', 'Comet', 'Asteroid', 'Rocket', 'Astronaut', 'Satellite'],
    traps: [],
  },
  {
    category: 'Gemstones',
    words: ['Ruby', 'Emerald', 'Sapphire', 'Pearl', 'Topaz', 'Opal', 'Amethyst'],
    traps: [],
  },
  {
    category: 'Metals',
    words: ['Gold', 'Silver', 'Copper', 'Iron', 'Aluminium', 'Brass', 'Platinum'],
    traps: [],
  },
  {
    category: 'Trees',
    words: ['Neem', 'Peepal', 'Banyan', 'Eucalyptus', 'Ashoka', 'Pine', 'Oak'],
    traps: [],
  },
  {
    category: 'Zodiac signs',
    words: ['Aries', 'Taurus', 'Gemini', 'Leo', 'Virgo', 'Libra', 'Capricorn'],
    traps: [],
  },
  {
    category: 'Weekdays',
    words: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    traps: [],
  },
  {
    category: 'Months',
    words: ['January', 'March', 'May', 'July', 'August', 'October', 'November'],
    traps: [],
  },
  {
    category: 'Hindi numbers',
    words: ['Ek', 'Do', 'Teen', 'Char', 'Paanch', 'Chhe', 'Saat'],
    traps: [],
  },
  {
    category: 'Feelings',
    words: ['Happy', 'Angry', 'Sad', 'Excited', 'Nervous', 'Bored', 'Surprised'],
    traps: [],
  },
  {
    category: 'Body sounds',
    words: ['Sneeze', 'Yawn', 'Hiccup', 'Cough', 'Blink', 'Wink', 'Whistle'],
    traps: [],
  },
  {
    category: 'Family',
    words: ['Mummy', 'Papa', 'Dadi', 'Nana', 'Chacha', 'Mama', 'Bua'],
    traps: [],
  },
  {
    category: 'Wedding',
    words: ['Mehendi', 'Sangeet', 'Baraat', 'Pheras', 'Mandap', 'Doli', 'Varmala'],
    traps: [],
  },
  {
    category: 'Festive things',
    words: ['Diya', 'Rangoli', 'Patakha', 'Kite', 'Lantern', 'Pichkari', 'Rakhi'],
    traps: [],
  },
  {
    category: 'Shoes',
    words: ['Sneakers', 'Sandals', 'Chappal', 'Boots', 'Loafers', 'Heels', 'Slippers'],
    traps: [],
  },
  {
    category: 'Accessories',
    words: ['Sunglasses', 'Belt', 'Wallet', 'Cap', 'Umbrella', 'Handbag', 'Scarf'],
    traps: [],
  },
  {
    category: 'Makeup',
    words: ['Lipstick', 'Kajal', 'Mascara', 'Foundation', 'Nail Polish', 'Bindi', 'Blush'],
    traps: [],
  },
  {
    category: 'Salon',
    words: ['Haircut', 'Shave', 'Facial', 'Manicure', 'Pedicure', 'Massage', 'Threading'],
    traps: [],
  },
  {
    category: 'Business people',
    words: ['Ratan Tata', 'Mukesh Ambani', 'Narayana Murthy', 'Azim Premji', 'Gautam Adani', 'Kiran Mazumdar', 'Anand Mahindra'],
    traps: [],
  },
];

export const SQUAD_PLANS: SquadPlan[] = [
  {
    name: 'HQ',
    people: 140,
    rounds: [
      {
        squadSize: 10,
        huntMs: 8 * 60_000,
        breakMs: 1 * 60_000,
        categories: [
          'Pets',
          'Predators',
          'Herbivores',
          'Aquatic animals',
          'Ice cream flavours',
          'Chocolates',
          'Mithai',
          'Biscuits',
          'Fruits',
          'Veggies',
          'North Indian food',
          'South Indian food',
          'Body parts',
          'Internal organs',
        ],
      },
      {
        squadSize: 5,
        huntMs: 8 * 60_000,
        breakMs: 0,
        categories: [
          'Birds',
          'Insects',
          'Cricket words',
          'Shapes',
          'Sports',
          'Board games',
          'Dances',
          'Festivals',
          'Cars',
          'Phone brands',
          'Watch brands',
          'Jewellery',
          'Airlines',
          'Office items',
          'Clothes',
          'Instruments',
          'Flowers',
          'Colours',
          'Planets',
          'Spices',
          'Rivers',
          'Cities',
          'Europe',
          'Asia',
          'Hot drinks',
          'Cold drinks',
          'Breakfast',
          'Weather',
        ],
      },
    ],
  },
  {
    name: 'Noida',
    people: 43,
    rounds: [
      {
        squadSize: 6,
        huntMs: 5 * 60_000,
        breakMs: 1 * 60_000,
        categories: [
          'Pets',
          'Predators',
          'Herbivores',
          'Aquatic animals',
          'Ice cream flavours',
          'Chocolates',
          'Mithai',
        ],
      },
      {
        squadSize: 5,
        huntMs: 5 * 60_000,
        breakMs: 1 * 60_000,
        categories: [
          'Fruits',
          'Veggies',
          'North Indian food',
          'South Indian food',
          'Body parts',
          'Internal organs',
          'Shapes',
          'Planets',
          'Colours',
        ],
      },
      {
        squadSize: 3,
        huntMs: 5 * 60_000,
        breakMs: 0,
        categories: [
          'Sports',
          'Board games',
          'Dances',
          'Festivals',
          'Cars',
          'Phone brands',
          'Watch brands',
          'Jewellery',
          'Airlines',
          'Office items',
          'Clothes',
          'Instruments',
          'Europe',
          'Asia',
        ],
      },
    ],
  },
  {
    name: 'Kolkata',
    people: 14,
    rounds: [
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Pets',
          'Predators',
          'Herbivores',
          'Aquatic animals',
          'Birds',
          'Insects',
          'Cricket words',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Ice cream flavours',
          'Chocolates',
          'Colours',
          'Fruits',
          'Veggies',
          'North Indian food',
          'South Indian food',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Body parts',
          'Internal organs',
          'Shapes',
          'Sports',
          'Board games',
          'Dances',
          'Festivals',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Cars',
          'Phone brands',
          'Watch brands',
          'Airlines',
          'Office items',
          'Planets',
          'Mithai',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 0,
        categories: [
          'Europe',
          'Asia',
          'Rivers',
          'Cities',
          'Hot drinks',
          'Cold drinks',
          'Breakfast',
        ],
      },
    ],
  },
  {
    name: 'Gurgaon',
    people: 13,
    rounds: [
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Pets',
          'Predators',
          'Herbivores',
          'Aquatic animals',
          'Birds',
          'Insects',
          'Cricket words',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Ice cream flavours',
          'Chocolates',
          'Colours',
          'Fruits',
          'Veggies',
          'North Indian food',
          'South Indian food',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Body parts',
          'Internal organs',
          'Shapes',
          'Sports',
          'Board games',
          'Dances',
          'Festivals',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 30_000,
        categories: [
          'Cars',
          'Phone brands',
          'Watch brands',
          'Airlines',
          'Office items',
          'Planets',
          'Mithai',
        ],
      },
      {
        squadSize: 2,
        huntMs: 180_000,
        breakMs: 0,
        categories: [
          'Europe',
          'Asia',
          'Rivers',
          'Cities',
          'Hot drinks',
          'Cold drinks',
          'Breakfast',
        ],
      },
    ],
  },
  {
    // 18 Dec 2026: every office picks its tab; HQ gets only the December
    // categories (it played the whole older bank on 19 Oct). Up to ~117 players
    // without a category twice; more borrow from the older bank.
    name: 'Gurgaon Office (HQ)',
    // Written for the turnout (79 and 73 played on 19 Oct), not the 160 on the list.
    people: 110,
    rounds: [
      { squadSize: 5, huntMs: 5 * 60_000, breakMs: 1 * 60_000, categories: [
          'Bollywood films',
          'IPL teams',
          'Yoga',
          'Harry Potter',
          'Music styles',
          'Social apps',
          'Design software',
          'Car makers',
          'Monuments',
          'Indian states',
          'Kitchen',
          'Stationery',
          'Fast food',
          'Dals',
          'On the table',
          'More veggies',
          'Animal sounds',
          'Trees',
          'Feelings',
          'Festive things',
          'Accessories',
          'Makeup',
          'Salon',
          'Business people',
        ] },
      { squadSize: 4, huntMs: 5 * 60_000, breakMs: 1 * 60_000, categories: [
          'Winter wear',
          'Film villains',
          'Indian sports stars',
          'Gym',
          'Cartoons',
          'TV shows',
          'Singers',
          'Video games',
          'Shopping apps',
          '3D words',
          'Computer parts',
          'Bikes',
          'Gurgaon spots',
          'Hill stations',
          'Capitals',
          'Currencies',
          'Bathroom',
          'Tools',
          'Hospital',
          'Desserts',
          'Breads',
          'Packet snacks',
          'Grains',
          'Cooking',
          'Prehistoric',
          'Gemstones',
          'Zodiac signs',
          'Hindi numbers',
          'Family',
          'Shoes',
        ] },
      { squadSize: 3, huntMs: 5 * 60_000, breakMs: 0, categories: [
          'Christmas time',
          'Bollywood stars',
          'Cricketers',
          'Footballers',
          'Olympic events',
          'Superheroes',
          'Fairy tales',
          'Web series',
          'Hollywood films',
          'Card games',
          'Childhood games',
          'Payments',
          'Work apps',
          'Code languages',
          'Office life',
          'Getting around',
          'Metro lines',
          'World landmarks',
          'Islands',
          'Far countries',
          'Languages',
          'Furniture',
          'Rooms',
          'Containers',
          'Jobs',
          'Street food',
          'Dry fruits',
          'Rice dishes',
          'Namkeen',
          'Dairy',
          'More fruits',
          'Farm animals',
          'Small animals',
          'Space',
          'Metals',
          'Weekdays',
          'Months',
          'Body sounds',
          'Wedding',
        ] },
    ],
  },
];

const nameKey = (name: string) => name.trim().toLowerCase();

/** A category by name (without case), or undefined. */
export function categoryNamed(name: string): SquadCategory | undefined {
  return SQUAD_BANK.find((entry) => nameKey(entry.category) === nameKey(name));
}

/** An office plan by name (without case), or undefined. */
export function planNamed(name: string): SquadPlan | undefined {
  return SQUAD_PLANS.find((plan) => nameKey(plan.name) === nameKey(name));
}
