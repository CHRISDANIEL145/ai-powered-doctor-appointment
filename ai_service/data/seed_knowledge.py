# Initialize medical knowledge base with sample data

"""
Script to initialize the medical knowledge base with sample symptoms,
diseases, and medical information for the AI Health Assistant.
"""
import asyncio
import httpx


async def seed_knowledge_base():
    """Seed the ChromaDB with initial medical knowledge."""
    
    base_url = "http://localhost:8000/api/knowledge/index"
    
    # Sample symptoms data
    symptoms_data = {
        "symptoms": [
            {
                "id": "s1",
                "name": "Headache",
                "description": "Pain in any region of the head. Can be sharp, throbbing, constant, or intermittent. Common causes include tension, migraine, dehydration, and eye strain.",
                "conditions": ["Migraine", "Tension headache", "Cluster headache", "Sinusitis"],
                "specialty": "Neurologist",
                "severity_range": "1-10"
            },
            {
                "id": "s2",
                "name": "Fever",
                "description": "Elevated body temperature above 38°C (100.4°F). Often indicates infection or inflammatory condition. May be accompanied by chills, sweating, and body aches.",
                "conditions": ["Viral infection", "Bacterial infection", "Flu", "COVID-19"],
                "specialty": "General Physician",
                "severity_range": "1-10"
            },
            {
                "id": "s3",
                "name": "Skin rash",
                "description": "Change in skin color, texture, or appearance. Can be itchy, painful, or asymptomatic. May indicate allergy, infection, or autoimmune condition.",
                "conditions": ["Eczema", "Psoriasis", "Allergic reaction", "Contact dermatitis"],
                "specialty": "Dermatologist",
                "severity_range": "1-10"
            },
            {
                "id": "s4",
                "name": "Chest pain",
                "description": "Pain or discomfort in the chest area. Can range from sharp to dull. May indicate cardiac, pulmonary, or musculoskeletal issues. Seek immediate care if severe.",
                "conditions": ["Angina", "Heart attack", "Acid reflux", "Muscle strain"],
                "specialty": "Cardiologist",
                "severity_range": "1-10"
            },
            {
                "id": "s5",
                "name": "Abdominal pain",
                "description": "Pain in the stomach or belly area. Can be cramping, sharp, or dull. Location and type help determine cause.",
                "conditions": ["Gastritis", "Appendicitis", "IBS", "Ulcer"],
                "specialty": "Gastroenterologist",
                "severity_range": "1-10"
            },
            {
                "id": "s6",
                "name": "Joint pain",
                "description": "Pain, stiffness, or swelling in joints. Common in knees, hips, hands, and shoulders. May worsen with activity or weather changes.",
                "conditions": ["Arthritis", "Gout", "Bursitis", "Injury"],
                "specialty": "Orthopedic",
                "severity_range": "1-10"
            },
            {
                "id": "s7",
                "name": "Cough",
                "description": "Reflex action to clear airways. Can be dry or productive (with mucus). Persistent cough lasting more than 3 weeks needs evaluation.",
                "conditions": ["Common cold", "Bronchitis", "Asthma", "Pneumonia"],
                "specialty": "General Physician",
                "severity_range": "1-10"
            },
            {
                "id": "s8",
                "name": "Anxiety",
                "description": "Feelings of worry, nervousness, or unease. May include physical symptoms like rapid heartbeat, sweating, and trembling.",
                "conditions": ["Generalized anxiety disorder", "Panic disorder", "Social anxiety", "PTSD"],
                "specialty": "Psychiatrist",
                "severity_range": "1-10"
            },
            {
                "id": "s9",
                "name": "Irregular periods",
                "description": "Changes in menstrual cycle length, frequency, or flow. Can indicate hormonal imbalance or other gynecological conditions.",
                "conditions": ["PCOS", "Thyroid disorder", "Stress", "Perimenopause"],
                "specialty": "Gynecologist",
                "severity_range": "1-10"
            },
            {
                "id": "s10",
                "name": "Eye redness",
                "description": "Red or bloodshot appearance of the white of the eye. May be accompanied by itching, discharge, or pain.",
                "conditions": ["Conjunctivitis", "Dry eye", "Allergy", "Eye strain"],
                "specialty": "Ophthalmologist",
                "severity_range": "1-10"
            }
        ]
    }
    
    # Sample diseases data
    diseases_data = {
        "diseases": [
            {
                "id": "d1",
                "name": "Type 2 Diabetes",
                "description": "A chronic condition affecting how the body processes blood sugar (glucose). Symptoms include increased thirst, frequent urination, and fatigue.",
                "symptoms": ["increased thirst", "frequent urination", "fatigue", "blurred vision"],
                "specialty": "General Physician",
                "urgency": "medium"
            },
            {
                "id": "d2",
                "name": "Hypertension",
                "description": "High blood pressure is a common condition where the force of blood against artery walls is too high. Often has no symptoms but increases risk of heart disease.",
                "symptoms": ["headache", "shortness of breath", "nosebleeds"],
                "specialty": "Cardiologist",
                "urgency": "medium"
            },
            {
                "id": "d3",
                "name": "Migraine",
                "description": "A neurological condition causing intense, throbbing headaches, often on one side of the head. May be accompanied by nausea and sensitivity to light.",
                "symptoms": ["severe headache", "nausea", "light sensitivity", "aura"],
                "specialty": "Neurologist",
                "urgency": "medium"
            },
            {
                "id": "d4",
                "name": "Asthma",
                "description": "A chronic respiratory condition causing airway inflammation and narrowing. Triggers include allergens, exercise, and cold air.",
                "symptoms": ["wheezing", "shortness of breath", "chest tightness", "cough"],
                "specialty": "General Physician",
                "urgency": "high"
            },
            {
                "id": "d5",
                "name": "PCOS",
                "description": "Polycystic Ovary Syndrome is a hormonal disorder affecting women of reproductive age. Causes irregular periods and may affect fertility.",
                "symptoms": ["irregular periods", "excess hair growth", "acne", "weight gain"],
                "specialty": "Gynecologist",
                "urgency": "low"
            }
        ]
    }
    
    # Sample medical information
    medical_info_data = {
        "medical_info": [
            {
                "id": "i1",
                "topic": "When to seek emergency care",
                "content": "Seek emergency medical care immediately for: chest pain, difficulty breathing, severe bleeding, loss of consciousness, signs of stroke (face drooping, arm weakness, speech difficulty), severe allergic reactions, or serious injuries.",
                "category": "Emergency",
                "source": "Medical Guidelines"
            },
            {
                "id": "i2",
                "topic": "Healthy lifestyle tips",
                "content": "Maintain good health with: regular exercise (150 minutes moderate activity weekly), balanced diet rich in fruits and vegetables, adequate sleep (7-9 hours), stress management, regular health checkups, and avoiding tobacco and excessive alcohol.",
                "category": "Prevention",
                "source": "WHO Guidelines"
            },
            {
                "id": "i3",
                "topic": "Common cold vs flu",
                "content": "Cold symptoms are milder and develop gradually: runny nose, sore throat, sneezing. Flu symptoms are more severe and sudden: high fever, body aches, fatigue, dry cough. Flu may require antiviral medication if caught early.",
                "category": "General Health",
                "source": "CDC"
            }
        ]
    }
    
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            # Index symptoms
            print("Indexing symptoms...")
            await client.post(base_url, json=symptoms_data)
            
            # Index diseases
            print("Indexing diseases...")
            await client.post(base_url, json=diseases_data)
            
            # Index medical info
            print("Indexing medical information...")
            await client.post(base_url, json=medical_info_data)
            
            # Check stats
            stats_response = await client.get("http://localhost:8000/api/knowledge/stats")
            print(f"Knowledge base stats: {stats_response.json()}")
            
            print("✅ Knowledge base seeded successfully!")
            
        except Exception as e:
            print(f"Error seeding knowledge base: {e}")


if __name__ == "__main__":
    asyncio.run(seed_knowledge_base())
