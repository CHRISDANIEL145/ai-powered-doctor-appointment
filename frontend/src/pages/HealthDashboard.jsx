import React, { useState, useEffect, useContext } from 'react';
import { AppContext } from '../context/AppContext';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';

const HealthDashboard = () => {
    const { token, userData, backendUrl } = useContext(AppContext);
    const navigate = useNavigate();

    const [healthTips, setHealthTips] = useState([
        {
            id: 1,
            title: "Stay Hydrated",
            description: "Drink at least 8 glasses of water daily to maintain optimal body function.",
            icon: "💧",
            category: "wellness"
        },
        {
            id: 2,
            title: "Get Quality Sleep",
            description: "Aim for 7-9 hours of sleep each night for better mental and physical health.",
            icon: "😴",
            category: "sleep"
        },
        {
            id: 3,
            title: "Regular Exercise",
            description: "30 minutes of moderate exercise daily can reduce disease risk significantly.",
            icon: "🏃",
            category: "fitness"
        },
        {
            id: 4,
            title: "Mindful Eating",
            description: "Include fruits and vegetables in every meal for essential nutrients.",
            icon: "🥗",
            category: "nutrition"
        }
    ]);

    const [upcomingAppointments, setUpcomingAppointments] = useState([]);
    const [healthStats, setHealthStats] = useState({
        appointmentsThisMonth: 0,
        reportsUploaded: 0,
        consultationsCompleted: 0
    });

    const [currentTipIndex, setCurrentTipIndex] = useState(0);

    // Rotate health tips
    useEffect(() => {
        const interval = setInterval(() => {
            setCurrentTipIndex((prev) => (prev + 1) % healthTips.length);
        }, 5000);
        return () => clearInterval(interval);
    }, [healthTips.length]);

    // Fetch user data
    useEffect(() => {
        if (token) {
            fetchAppointments();
        }
    }, [token]);

    const fetchAppointments = async () => {
        try {
            const response = await axios.get(`${backendUrl}/api/user/appointments`, {
                headers: { token }
            });
            if (response.data.success) {
                const upcoming = response.data.appointments
                    .filter(apt => !apt.cancelled && !apt.isCompleted)
                    .slice(0, 3);
                setUpcomingAppointments(upcoming);
                setHealthStats(prev => ({
                    ...prev,
                    appointmentsThisMonth: response.data.appointments.length
                }));
            }
        } catch (error) {
            console.error('Error fetching appointments:', error);
        }
    };

    if (!token) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center">
                <div className="text-center">
                    <h2 className="text-2xl font-bold text-gray-800 mb-4">Welcome to Health Dashboard</h2>
                    <p className="text-gray-600 mb-6">Please login to view your personalized health insights</p>
                    <button
                        onClick={() => navigate('/login')}
                        className="bg-primary text-white px-8 py-3 rounded-full hover:bg-primary/90 transition-colors"
                    >
                        Login Now
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="py-8">
            {/* Header */}
            <div className="mb-8">
                <h1 className="text-3xl font-bold text-gray-800">
                    Hello, {userData?.name?.split(' ')[0] || 'there'}! 👋
                </h1>
                <p className="text-gray-600 mt-2">Here's your health overview for today</p>
            </div>

            {/* Quick Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                <div className="bg-gradient-to-br from-blue-500 to-blue-600 rounded-2xl p-6 text-white">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-blue-100 text-sm">Appointments</p>
                            <p className="text-3xl font-bold mt-1">{healthStats.appointmentsThisMonth}</p>
                        </div>
                        <div className="w-12 h-12 bg-white/20 rounded-full flex items-center justify-center">
                            <span className="text-2xl">📅</span>
                        </div>
                    </div>
                </div>

                <div className="bg-gradient-to-br from-emerald-500 to-emerald-600 rounded-2xl p-6 text-white">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-emerald-100 text-sm">Reports Uploaded</p>
                            <p className="text-3xl font-bold mt-1">{healthStats.reportsUploaded}</p>
                        </div>
                        <div className="w-12 h-12 bg-white/20 rounded-full flex items-center justify-center">
                            <span className="text-2xl">📋</span>
                        </div>
                    </div>
                </div>

                <div className="bg-gradient-to-br from-purple-500 to-purple-600 rounded-2xl p-6 text-white">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-purple-100 text-sm">AI Consultations</p>
                            <p className="text-3xl font-bold mt-1">{healthStats.consultationsCompleted}</p>
                        </div>
                        <div className="w-12 h-12 bg-white/20 rounded-full flex items-center justify-center">
                            <span className="text-2xl">🤖</span>
                        </div>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                {/* Health Tip of the Day */}
                <div className="bg-gradient-to-br from-orange-50 to-yellow-50 rounded-2xl p-6 border border-orange-100">
                    <h3 className="text-lg font-semibold text-gray-800 mb-4 flex items-center gap-2">
                        <span>💡</span> Health Tip of the Day
                    </h3>
                    <div className="bg-white rounded-xl p-6 shadow-sm">
                        <div className="flex items-start gap-4">
                            <span className="text-4xl">{healthTips[currentTipIndex].icon}</span>
                            <div>
                                <h4 className="font-semibold text-gray-800">{healthTips[currentTipIndex].title}</h4>
                                <p className="text-gray-600 mt-2">{healthTips[currentTipIndex].description}</p>
                            </div>
                        </div>
                    </div>
                    {/* Tip indicators */}
                    <div className="flex justify-center gap-2 mt-4">
                        {healthTips.map((_, index) => (
                            <button
                                key={index}
                                onClick={() => setCurrentTipIndex(index)}
                                className={`w-2 h-2 rounded-full transition-all ${index === currentTipIndex ? 'bg-orange-500 w-6' : 'bg-orange-200'
                                    }`}
                            />
                        ))}
                    </div>
                </div>

                {/* Upcoming Appointments */}
                <div className="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                            <span>📅</span> Upcoming Appointments
                        </h3>
                        <button
                            onClick={() => navigate('/my-appointments')}
                            className="text-primary text-sm hover:underline"
                        >
                            View all
                        </button>
                    </div>

                    {upcomingAppointments.length > 0 ? (
                        <div className="space-y-4">
                            {upcomingAppointments.map((apt, index) => (
                                <div key={index} className="flex items-center gap-4 p-4 bg-gray-50 rounded-xl">
                                    <img
                                        src={apt.docData?.image}
                                        alt={apt.docData?.name}
                                        className="w-12 h-12 rounded-full object-cover"
                                    />
                                    <div className="flex-1">
                                        <p className="font-medium text-gray-800">{apt.docData?.name}</p>
                                        <p className="text-sm text-gray-500">{apt.docData?.speciality}</p>
                                    </div>
                                    <div className="text-right">
                                        <p className="text-sm font-medium text-primary">{apt.slotDate}</p>
                                        <p className="text-xs text-gray-500">{apt.slotTime}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="text-center py-8">
                            <p className="text-gray-500 mb-4">No upcoming appointments</p>
                            <button
                                onClick={() => navigate('/doctors')}
                                className="bg-primary text-white px-6 py-2 rounded-full text-sm hover:bg-primary/90"
                            >
                                Book Now
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Quick Actions */}
            <div className="mt-8">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">Quick Actions</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <button
                        onClick={() => navigate('/doctors')}
                        className="bg-white border border-gray-200 rounded-xl p-6 hover:border-primary hover:shadow-md transition-all text-center group"
                    >
                        <span className="text-3xl mb-2 block group-hover:scale-110 transition-transform">👨‍⚕️</span>
                        <p className="text-sm font-medium text-gray-700">Find Doctor</p>
                    </button>
                    <button
                        onClick={() => navigate('/my-appointments')}
                        className="bg-white border border-gray-200 rounded-xl p-6 hover:border-primary hover:shadow-md transition-all text-center group"
                    >
                        <span className="text-3xl mb-2 block group-hover:scale-110 transition-transform">📋</span>
                        <p className="text-sm font-medium text-gray-700">My Appointments</p>
                    </button>
                    <button
                        onClick={() => navigate('/my-profile')}
                        className="bg-white border border-gray-200 rounded-xl p-6 hover:border-primary hover:shadow-md transition-all text-center group"
                    >
                        <span className="text-3xl mb-2 block group-hover:scale-110 transition-transform">👤</span>
                        <p className="text-sm font-medium text-gray-700">My Profile</p>
                    </button>
                    <button
                        onClick={() => {/* Open AI Assistant */ }}
                        className="bg-gradient-to-br from-primary to-blue-600 rounded-xl p-6 hover:shadow-md transition-all text-center group text-white"
                    >
                        <span className="text-3xl mb-2 block group-hover:scale-110 transition-transform">🤖</span>
                        <p className="text-sm font-medium">AI Assistant</p>
                    </button>
                </div>
            </div>
        </div>
    );
};

export default HealthDashboard;
